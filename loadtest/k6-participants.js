// k6 load test: simulated participants playing Round 1.
//
// Each virtual user (VU) is one real participant account made by
// scripts/loadtest-users.ts. It logs in, picks a Round 1 path, then loops:
// background polling (as the IDE does), "thinking", Run on the examples, and
// sometimes Submit followed by polling for the verdict.
//
// On the practice problems from scripts/loadtest-problems.ts it sends a correct
// solution (Python, C++ or Java) most of the time and wrong code otherwise, so
// Judge0 sees realistic work. On any other problem it sends wrong code.
//
// Round 1 must be ACTIVE before the test starts. See loadtest/README.md.
//
// Environment:
//   LOADTEST_PASSWORD  password given to scripts/loadtest-users.ts (required)
//   BASE_URL           site to test (default https://codeofiesta.duckdns.org)
//   USERS              number of participants, at most 2 x teams created (default 100)
//   PROFILE            steady (default): ramp up over 2 min, hold, ramp down
//                      burst: everyone runs and submits at once, like a round start
//   HOLD               how long steady holds full load (default 8m)
//   CORRECT            share of Runs/Submits that send a correct solution (default 0.7)

import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import { Counter, Rate, Trend } from 'k6/metrics';

import { SOLUTIONS_BY_TITLE } from './problems.js';

const BASE_URL = (__ENV.BASE_URL || 'https://codeofiesta.duckdns.org').replace(/\/+$/, '');
const PASSWORD = __ENV.LOADTEST_PASSWORD;
const USERS = Number(__ENV.USERS || 100);
const PROFILE = __ENV.PROFILE || 'steady';
const BURST = PROFILE === 'burst';
const CORRECT = Number(__ENV.CORRECT || 0.7);

if (!PASSWORD) {
  throw new Error('Set LOADTEST_PASSWORD (the password used with scripts/loadtest-users.ts).');
}

// Run results the app gave up waiting for: the participant would see "pending".
const runPending = new Rate('run_pending');
// Time from clicking Submit until the verdict is ready.
const submitToVerdict = new Trend('submit_to_verdict', true);
// Requests refused by the app's own cooldowns (5 s per user for Run, 10 s per
// team for Submit). Expected now and then; not counted as failures.
const cooldownHits = new Counter('cooldown_hits');
const verdicts = new Counter('verdicts');

export const options = {
  // Keep each participant's session cookie between loop iterations. By default
  // k6 clears cookies every iteration, which logs everyone out after one loop.
  noCookiesReset: true,
  scenarios: BURST
    ? {
        burst: {
          executor: 'per-vu-iterations',
          vus: USERS,
          iterations: 3,
          maxDuration: '10m',
        },
      }
    : {
        participants: {
          executor: 'ramping-vus',
          startVUs: 0,
          stages: [
            { duration: '2m', target: USERS },
            { duration: __ENV.HOLD || '8m', target: USERS },
            { duration: '1m', target: 0 },
          ],
          gracefulRampDown: '30s',
        },
      },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{name:run}': ['p(95)<10000'],
    run_pending: ['rate<0.01'],
    checks: ['rate>0.99'],
  },
};

const JSON_HEADERS = { 'Content-Type': 'application/json' };
// Cooldown replies (429) are part of normal behaviour.
const OK_OR_COOLDOWN = http.expectedStatuses(200, 429);
const PATHS = ['TRIANGLE', 'CIRCLE', 'SQUARE', 'STAR'];

// Wrong programs, one per language: each echoes its input, so it compiles and
// runs like a real solution but fails.
const PROGRAMS = [
  {
    language: 'python',
    weight: 50,
    code: 'import sys\nprint(sys.stdin.read().strip())\n',
  },
  {
    language: 'cpp',
    weight: 35,
    code:
      '#include <iostream>\n#include <string>\nusing namespace std;\n' +
      'int main() {\n  string line;\n  while (getline(cin, line)) cout << line << "\\n";\n  return 0;\n}\n',
  },
  {
    language: 'java',
    weight: 15,
    code:
      'import java.util.Scanner;\npublic class Main {\n  public static void main(String[] args) {\n' +
      '    Scanner in = new Scanner(System.in);\n    while (in.hasNextLine()) System.out.println(in.nextLine());\n  }\n}\n',
  },
];

// Module-level state is per VU in k6: one participant per VU.
const state = { loggedIn: false, problems: [] };

function identity() {
  const id = exec.vu.idInTest; // 1, 2, 3, ...
  const team = Math.ceil(id / 2);
  const member = id % 2 === 1 ? 1 : 2;
  return { team, member, email: `lt-${String(team).padStart(3, '0')}-${member}@loadtest.invalid` };
}

// Picks a language by weight, then the correct solution for this problem
// (when there is one) or the wrong program.
function pickProgram(problem) {
  let roll = Math.random() * 100;
  let wrong = PROGRAMS[0];
  for (const program of PROGRAMS) {
    roll -= program.weight;
    if (roll < 0) {
      wrong = program;
      break;
    }
  }
  const solution = SOLUTIONS_BY_TITLE[problem.title]?.[wrong.language];
  if (solution && Math.random() < CORRECT) return { language: wrong.language, code: solution };
  return wrong;
}

function between(min, max) {
  return min + Math.random() * (max - min);
}

function json(res) {
  try {
    return res.json();
  } catch (e) {
    return null;
  }
}

function login() {
  const { email } = identity();
  const res = http.post(`${BASE_URL}/api/auth/login`, JSON.stringify({ email, password: PASSWORD }), {
    headers: JSON_HEADERS,
    tags: { name: 'login' },
  });
  state.loggedIn = check(res, { 'login ok': (r) => r.status === 200 });
}

function loadProblems() {
  const { team, member } = identity();

  const path = http.get(`${BASE_URL}/api/rounds/1/path`, { tags: { name: 'path_status' } });
  const locked = json(path)?.locked === true;

  // Member 1 chooses the team's path; member 2 waits for it, as a real pair would.
  if (!locked && member === 1) {
    http.post(`${BASE_URL}/api/rounds/1/path`, JSON.stringify({ path: PATHS[team % PATHS.length] }), {
      headers: JSON_HEADERS,
      tags: { name: 'path_select' },
    });
  }

  const questions = http.get(`${BASE_URL}/api/rounds/1/questions`, { tags: { name: 'questions' } });
  check(questions, { 'questions ok': (r) => r.status === 200 });
  const list = json(questions);
  state.problems = Array.isArray(list)
    ? list.filter((p) => p.id).map((p) => ({ id: p.id, title: p.title }))
    : [];
}

// What the open IDE requests by itself every few seconds.
function backgroundPolling() {
  http.get(`${BASE_URL}/api/integrity/status`, { tags: { name: 'integrity_status' } });
  http.get(`${BASE_URL}/api/rounds/status`, { tags: { name: 'rounds_status' } });
  http.get(`${BASE_URL}/api/assistant/quota?round=1`, { tags: { name: 'assistant_quota' } });
}

function runExamples(problemId, program) {
  const res = http.post(
    `${BASE_URL}/api/submissions/run`,
    JSON.stringify({ problemId, code: program.code, language: program.language, mode: 'examples', roundNumber: 1 }),
    { headers: JSON_HEADERS, tags: { name: 'run' }, timeout: '60s', responseCallback: OK_OR_COOLDOWN },
  );
  if (res.status === 429) {
    cooldownHits.add(1, { action: 'run' });
    return;
  }
  check(res, { 'run ok': (r) => r.status === 200 });
  const body = json(res);
  if (body && Array.isArray(body.cases)) {
    runPending.add(body.cases.some((c) => c.verdict === 'PENDING'));
  }
}

function submit(problemId, program) {
  const started = Date.now();
  const res = http.post(
    `${BASE_URL}/api/submissions/submit`,
    JSON.stringify({ problemId, code: program.code, language: program.language, roundNumber: 1 }),
    { headers: JSON_HEADERS, tags: { name: 'submit' }, timeout: '60s', responseCallback: OK_OR_COOLDOWN },
  );
  if (res.status === 429) {
    cooldownHits.add(1, { action: 'submit' });
    return;
  }
  if (!check(res, { 'submit ok': (r) => r.status === 200 })) return;

  const submissionId = json(res)?.submissionId;
  if (!submissionId) return;

  // The IDE polls about once a second until the verdict is in.
  for (let i = 0; i < 90; i += 1) {
    sleep(1);
    const poll = http.get(`${BASE_URL}/api/submissions/${submissionId}`, {
      tags: { name: 'submission_poll' },
      timeout: '30s',
    });
    const status = json(poll)?.status;
    if (poll.status === 200 && status && status !== 'processing') {
      submitToVerdict.add(Date.now() - started);
      verdicts.add(1, { verdict: String(status) });
      return;
    }
  }
  check(null, { 'verdict within 90 s': () => false });
}

export default function () {
  if (!state.loggedIn) {
    login();
    if (!state.loggedIn) {
      sleep(10);
      return;
    }
  }

  if (state.problems.length === 0) {
    loadProblems();
    if (state.problems.length === 0) {
      sleep(5); // path not chosen yet, or the round isn't active
      return;
    }
  }

  backgroundPolling();

  // Reading and typing. A burst skips most of it, like a round-start rush.
  sleep(BURST ? between(0, 3) : between(15, 35));

  const problem = state.problems[Math.floor(Math.random() * state.problems.length)];
  const problemId = problem.id;
  const program = pickProgram(problem);

  runExamples(problemId, program);

  // Run cooldown is 5 s per user; submit about one cycle in three.
  if (BURST || Math.random() < 0.35) {
    sleep(between(6, 10));
    submit(problemId, program);
  }
}
