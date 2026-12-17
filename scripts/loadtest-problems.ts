// Adds the practice problems from loadtest/problems.js to the database, each
// with 15 test cases (2 visible, also shown as examples, and 13 hidden), and
// checks them against Judge0.
//
//   node --import tsx scripts/loadtest-problems.ts create   # add or refresh them
//   node --import tsx scripts/loadtest-problems.ts verify   # judge every solution
//
// Remove them again with scripts/loadtest-problems-cleanup.ts.
//
// The problems are active as soon as they are created, so participants of a
// running round can get them: create them for testing, and clean up before
// the contest. Test cases are generated from a fixed seed, so every run of
// `create` produces exactly the same tests.
import mongoose from 'mongoose';
import { loadEnvConfig } from '@next/env';

loadEnvConfig(process.cwd());

import connectDB from '../src/lib/db';
import { getBatchSubmissions } from '../src/lib/judge0';
import Problem from '../src/models/Problem';
import { parseBundleResult, startBundle } from '../src/app/api/_services/judge-bundle';
import { LOADTEST_PROBLEMS, TITLE_PREFIX } from '../loadtest/problems.js';

const TEST_COUNT = 15;
const VISIBLE_COUNT = 2;

type Rng = { int: (lo: number, hi: number) => number; pick: <T>(items: T[]) => T };

// mulberry32: small, fast and deterministic.
function makeRng(seed: number): Rng {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (items) => items[Math.floor(next() * items.length)],
  };
}

function seedFor(key: string): number {
  let hash = 2166136261;
  for (const ch of key) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  return hash >>> 0;
}

// Test sizes: two small visible tests, then hidden tests growing to the maximum.
function size(index: number, max: number, small = 5): number {
  if (index < VISIBLE_COUNT) return Math.min(max, small + index * 3);
  // Hidden tests: four tiny edge sizes, then fractions of the maximum.
  const edge = [1, 2, 3, 10];
  const fractions = [0.01, 0.02, 0.05, 0.1, 0.2, 0.4, 0.6, 0.8, 1];
  const hidden = index - VISIBLE_COUNT;
  const value = hidden < edge.length ? edge[hidden] : Math.round(max * fractions[hidden - edge.length]);
  return Math.max(1, Math.min(max, value));
}

const tokens = (input: string) => input.trim().split(/\s+/);
const numbers = (input: string) => tokens(input).map(Number);
const list = (rng: Rng, n: number, lo: number, hi: number) => Array.from({ length: n }, () => rng.int(lo, hi));
const word = (rng: Rng, len: number, letters = 'abcdefghijklmnopqrstuvwxyz') =>
  Array.from({ length: len }, () => rng.pick([...letters])).join('');

type Generator = {
  generate: (index: number, rng: Rng) => string;
  solve: (input: string) => string;
};

const GENERATORS: Record<string, Generator> = {
  'digit-sum-total': {
    generate: (i, r) => {
      const n = size(i, 5000);
      return `${n}\n${list(r, n, 0, 1_000_000_000).join(' ')}`;
    },
    solve: (input) => {
      const [n, ...rest] = tokens(input);
      let sum = 0;
      for (const value of rest.slice(0, Number(n))) for (const ch of value) sum += Number(ch);
      return String(sum);
    },
  },
  'prime-counter': {
    generate: (i, r) => {
      const fixed = [10, 30, 1, 2, 3, 4];
      return String(i < fixed.length ? fixed[i] : i === TEST_COUNT - 1 ? 200_000 : r.int(5, 200_000));
    },
    solve: (input) => {
      const n = Number(input.trim());
      const composite = new Uint8Array(n + 1);
      let count = 0;
      for (let i = 2; i <= n; i++) {
        if (composite[i]) continue;
        count++;
        for (let j = i * i; j <= n; j += i) composite[j] = 1;
      }
      return String(count);
    },
  },
  'array-gcd': {
    generate: (i, r) => {
      const n = size(i, 5000);
      const base = r.pick([1, 2, 3, 6, 7, 12, 30, 97, 1000, 65536]);
      const cap = Math.floor(1_000_000_000 / base);
      return `${n}\n${Array.from({ length: n }, () => base * r.int(1, cap)).join(' ')}`;
    },
    solve: (input) => {
      const [n, ...values] = numbers(input);
      let g = 0;
      for (const value of values.slice(0, n)) {
        let a = g;
        let b = value;
        while (b) [a, b] = [b, a % b];
        g = a;
      }
      return String(g);
    },
  },
  'reverse-words': {
    generate: (i, r) => {
      const n = size(i, 3000, 3);
      return Array.from({ length: n }, () => word(r, r.int(1, 10))).join(' ');
    },
    solve: (input) => tokens(input).reverse().join(' '),
  },
  'vowel-counter': {
    generate: (i, r) => word(r, size(i, 50_000, 8)),
    solve: (input) => String([...input.trim()].filter((ch) => 'aeiou'.includes(ch)).length),
  },
  'run-length': {
    generate: (i, r) => {
      const target = size(i, 50_000, 8);
      let s = '';
      while (s.length < target) s += r.pick([...'abcde']).repeat(Math.min(target - s.length, r.int(1, 9)));
      return s;
    },
    solve: (input) => {
      const s = input.trim();
      let out = '';
      for (let i = 0; i < s.length; ) {
        let j = i;
        while (j < s.length && s[j] === s[i]) j++;
        out += s[i] + (j - i);
        i = j;
      }
      return out;
    },
  },
  'best-subarray': {
    generate: (i, r) => {
      const n = size(i, 5000);
      return `${n}\n${list(r, n, -10_000, 10_000).join(' ')}`;
    },
    solve: (input) => {
      const [n, ...values] = numbers(input);
      const a = values.slice(0, n);
      let best = a[0];
      let cur = a[0];
      for (const v of a.slice(1)) {
        cur = Math.max(v, cur + v);
        best = Math.max(best, cur);
      }
      return String(best);
    },
  },
  'second-largest': {
    generate: (i, r) => {
      const n = size(i, 5000);
      // Some tests use a single repeated value, where the answer is -1.
      if (i === 2 || i === 5) return `${n}\n${Array(n).fill(r.int(0, 1_000_000)).join(' ')}`;
      return `${n}\n${list(r, n, 0, i % 2 ? 50 : 1_000_000).join(' ')}`;
    },
    solve: (input) => {
      const [n, ...values] = numbers(input);
      const distinct = [...new Set(values.slice(0, n))].sort((a, b) => a - b);
      return String(distinct.length > 1 ? distinct[distinct.length - 2] : -1);
    },
  },
  'pairs-with-target': {
    generate: (i, r) => {
      const n = size(i, 5000);
      const hi = r.pick([10, 100, 1000]);
      return `${n} ${r.int(0, hi * 2)}\n${list(r, n, 0, hi).join(' ')}`;
    },
    solve: (input) => {
      const [n, k, ...values] = numbers(input);
      const seen = new Map<number, number>();
      let pairs = 0;
      for (const v of values.slice(0, n)) {
        pairs += seen.get(k - v) ?? 0;
        seen.set(v, (seen.get(v) ?? 0) + 1);
      }
      return String(pairs);
    },
  },
  'number-staircase': {
    generate: (i) => String(i < VISIBLE_COUNT ? 3 + i : Math.min(60, 1 + (i - VISIBLE_COUNT) * 5)),
    solve: (input) => {
      const n = Number(input.trim());
      return Array.from({ length: n }, (_, i) => Array.from({ length: i + 1 }, (_, j) => j + 1).join(' ')).join('\n');
    },
  },
  'fizzbuzz-lines': {
    generate: (i, r) => String(i < VISIBLE_COUNT ? 15 + i : i === TEST_COUNT - 1 ? 2000 : r.int(1, 2000)),
    solve: (input) => {
      const n = Number(input.trim());
      return Array.from({ length: n }, (_, k) => {
        const i = k + 1;
        return i % 15 === 0 ? 'FizzBuzz' : i % 3 === 0 ? 'Fizz' : i % 5 === 0 ? 'Buzz' : String(i);
      }).join('\n');
    },
  },
  'collatz-steps': {
    generate: (i, r) => {
      const n = size(i, 300, 3);
      return `${n}\n${list(r, n, 1, 1_000_000).join(' ')}`;
    },
    solve: (input) => {
      const [n, ...values] = numbers(input);
      return values
        .slice(0, n)
        .map((start) => {
          let v = start;
          let steps = 0;
          while (v !== 1) {
            v = v % 2 === 0 ? v / 2 : 3 * v + 1;
            steps++;
          }
          return String(steps);
        })
        .join('\n');
    },
  },
  'running-totals': {
    generate: (i, r) => {
      const n = size(i, 5000);
      return `${n}\n${list(r, n, -100_000, 100_000).join(' ')}`;
    },
    solve: (input) => {
      const [n, ...values] = numbers(input);
      let sum = 0;
      return values
        .slice(0, n)
        .map((v) => String((sum += v)))
        .join(' ');
    },
  },
  'balanced-brackets': {
    generate: (i, r) => {
      const half = Math.max(1, Math.floor(size(i, 50_000, 4) / 2));
      const open = '([{';
      const close: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
      const stack: string[] = [];
      let s = '';
      for (let k = 0; k < half; k++) {
        const ch = r.pick([...open]);
        s += ch;
        stack.push(ch);
        while (stack.length && r.int(0, 1)) s += close[stack.pop()!];
      }
      while (stack.length) s += close[stack.pop()!];
      // About half the tests get one bracket broken, so they are unbalanced.
      if (i % 2 === 1) {
        const at = r.int(0, s.length - 1);
        s = s.slice(0, at) + r.pick([...'()[]{}'.replace(s[at], '')]) + s.slice(at + 1);
      }
      return s;
    },
    solve: (input) => {
      const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
      const stack: string[] = [];
      for (const ch of input.trim()) {
        if ('([{'.includes(ch)) stack.push(ch);
        else if (stack.pop() !== pairs[ch]) return 'NO';
      }
      return stack.length ? 'NO' : 'YES';
    },
  },
  'matrix-transpose': {
    generate: (i, r) => {
      const rows = i < VISIBLE_COUNT ? 2 + i : r.int(1, 60);
      const cols = i < VISIBLE_COUNT ? 3 : i === TEST_COUNT - 1 ? 60 : r.int(1, 60);
      const lines = Array.from({ length: rows }, () => list(r, cols, -1000, 1000).join(' '));
      return `${rows} ${cols}\n${lines.join('\n')}`;
    },
    solve: (input) => {
      const [rows, cols, ...cells] = numbers(input);
      return Array.from({ length: cols }, (_, j) =>
        Array.from({ length: rows }, (_, i) => cells[i * cols + j]).join(' '),
      ).join('\n');
    },
  },
  'fibonacci-modulo': {
    generate: (i, r) => {
      const fixed = [10, 20, 0, 1, 2];
      return String(i < fixed.length ? fixed[i] : i === TEST_COUNT - 1 ? 100_000 : r.int(3, 100_000));
    },
    solve: (input) => {
      const n = Number(input.trim());
      let a = 0;
      let b = 1;
      for (let i = 0; i < n; i++) [a, b] = [b, (a + b) % 1_000_000_007];
      return String(a);
    },
  },
  'modular-power': {
    generate: (i, r) => {
      if (i === 0) return '2 10 1000';
      if (i === 1) return '3 5 7';
      if (i === 2) return '5 0 13';
      if (i === 3) return '0 5 9';
      if (i === 4) return '123 456 1';
      return `${r.int(0, 1_000_000_000)} ${r.int(0, 1_000_000_000)} ${r.int(1, 1_000_000_000)}`;
    },
    solve: (input) => {
      const [a, b, m] = tokens(input).map(BigInt);
      const [zero, one] = [BigInt(0), BigInt(1)];
      let result = one % m;
      let base = a % m;
      let exp = b;
      while (exp > zero) {
        if (exp & one) result = (result * base) % m;
        base = (base * base) % m;
        exp >>= one;
      }
      return String(result);
    },
  },
  'digital-root': {
    generate: (i, r) => {
      if (i === 0) return '38';
      if (i === 1) return '12345';
      if (i === 2) return '0';
      if (i === 3) return '9';
      const length = size(i, 1000, 1);
      return String(r.int(1, 9)) + word(r, length - 1, '0123456789');
    },
    solve: (input) => {
      let sum = 0;
      for (const ch of input.trim()) sum += Number(ch);
      return String(sum === 0 ? 0 : 1 + ((sum - 1) % 9));
    },
  },
};

type TestCase = { input: string; expectedOutput: string };

function buildTests(key: string): TestCase[] {
  const generator = GENERATORS[key];
  if (!generator) throw new Error(`No test generator for ${key}`);
  const rng = makeRng(seedFor(key));
  return Array.from({ length: TEST_COUNT }, (_, index) => {
    const input = generator.generate(index, rng);
    return { input, expectedOutput: generator.solve(input) };
  });
}

async function create() {
  await connectDB();
  let added = 0;
  let refreshed = 0;

  for (const spec of LOADTEST_PROBLEMS) {
    const tests = buildTests(spec.key);
    const visible = tests.slice(0, VISIBLE_COUNT);
    const result = await Problem.updateOne(
      { title: TITLE_PREFIX + spec.title },
      {
        $set: {
          title: TITLE_PREFIX + spec.title,
          description: spec.description,
          difficulty: spec.difficulty,
          roundNumber: spec.roundNumber,
          topic: spec.topic,
          constraints: spec.constraints,
          inputFormat: spec.inputFormat,
          outputFormat: spec.outputFormat,
          examples: visible.map((test) => ({
            input: test.input,
            output: test.expectedOutput,
            explanation: 'Sample test case.',
          })),
          visibleTestCases: visible,
          hiddenTestCases: tests.slice(VISIBLE_COUNT),
          allowedLanguages: ['cpp', 'c', 'java', 'python', 'javascript', 'go'],
          round3Constraints: { recursionRequired: false, noLoops: false, maxLines: null },
          cpuTimeLimit: 2.0,
          memoryLimit: 128_000,
          isActive: true,
        },
      },
      { upsert: true },
    );
    if (result.upsertedCount) added++;
    else refreshed++;
  }

  const perRound = [1, 2, 3].map(
    (round) => `Round ${round}: ${LOADTEST_PROBLEMS.filter((p: { roundNumber: number }) => p.roundNumber === round).length}`,
  );
  console.log(`Added ${added} and refreshed ${refreshed} load-test problem(s), ${TEST_COUNT} test cases each.`);
  console.log(perRound.join(', '));
  console.log('They are active now. Remove them before the contest with scripts/loadtest-problems-cleanup.ts.');
}

// Judges every stored problem with its Python, C++ and Java solutions (all
// 15 tests must pass) and with a wrong program (which must not pass), so the
// test cases, the solutions and Judge0 are all checked together.
async function verify() {
  if (!process.env.JUDGE0_API_URL) throw new Error('JUDGE0_API_URL is not set.');
  await connectDB();

  const problems = await Problem.find({ title: { $regex: `^${escapeRegex(TITLE_PREFIX)}` } }).lean();
  if (problems.length === 0) throw new Error('No load-test problems found. Run `create` first.');

  type Check = { title: string; language: string; source: string; wantAll: boolean; tests: TestCase[] };
  const checks: Check[] = [];
  for (const problem of problems) {
    const spec = LOADTEST_PROBLEMS.find((p: { title: string }) => TITLE_PREFIX + p.title === problem.title);
    if (!spec) continue;
    const tests = [...(problem.visibleTestCases ?? []), ...(problem.hiddenTestCases ?? [])].map((t) => ({
      input: t.input,
      expectedOutput: t.expectedOutput,
    }));
    for (const [language, source] of Object.entries(spec.solutions as Record<string, string>)) {
      checks.push({ title: spec.title, language, source, wantAll: true, tests });
    }
    checks.push({ title: spec.title, language: 'python', source: 'print(42)\n', wantAll: false, tests });
  }

  let failures = 0;
  for (let i = 0; i < checks.length; i += 4) {
    await Promise.all(
      checks.slice(i, i + 4).map(async (check) => {
        const started = Date.now();
        try {
          const job = await startBundle({
            sourceCode: check.source,
            language: check.language,
            tests: check.tests,
            cpuTimeLimit: 2,
            memoryLimit: 128_000,
            stopOnFirstFailure: true,
            captureOutput: 'failure',
          });
          let outcome = null;
          for (let poll = 0; poll < 360 && !outcome; poll++) {
            await new Promise((resolve) => setTimeout(resolve, 500));
            const { submissions } = await getBatchSubmissions([job.token]);
            const parsed = parseBundleResult(submissions[0], job);
            if (parsed.finished) outcome = parsed;
          }
          if (!outcome) throw new Error('Judge0 did not finish within 3 minutes');

          const passed = outcome.cases.filter((c) => c.status === 'ACCEPTED').length;
          const ok = check.wantAll ? passed === check.tests.length : passed < check.tests.length;
          if (!ok) failures++;
          const failed = outcome.cases.find((c) => c.status !== 'ACCEPTED' && c.status !== 'SKIPPED');
          const label = check.wantAll ? check.language : 'wrong code';
          console.log(
            `${ok ? 'ok  ' : 'FAIL'} ${check.title.padEnd(20)} ${label.padEnd(10)} ${passed}/${check.tests.length} passed` +
              `${failed && check.wantAll ? `, test ${failed.index + 1}: ${failed.status} ${failed.detail ?? ''}` : ''}` +
              `${outcome.compileError && check.wantAll ? ` ${outcome.compileError.slice(0, 160)}` : ''}` +
              `  ${((Date.now() - started) / 1000).toFixed(1)}s`,
          );
        } catch (error) {
          failures++;
          console.log(`FAIL ${check.title.padEnd(20)} ${check.language.padEnd(10)} ERROR ${(error as Error).message}`);
        }
      }),
    );
  }

  console.log(`\n${checks.length - failures}/${checks.length} checks passed.`);
  if (failures) process.exitCode = 1;
}

function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function main() {
  const command = process.argv[2];
  if (command === 'create') await create();
  else if (command === 'verify') await verify();
  else {
    console.log('Usage: node --import tsx scripts/loadtest-problems.ts <create|verify>');
    console.log('Remove the problems with: node --import tsx scripts/loadtest-problems-cleanup.ts');
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
