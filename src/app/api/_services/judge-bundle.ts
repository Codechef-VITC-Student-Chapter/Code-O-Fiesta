// Compile-once judging.
//
// Every test case of a Run or Submit used to be its own Judge0 job, so the
// program was compiled once per test case. Here the whole Run or Submit is
// one Judge0 "multi-file program" job (language 89): the sandbox compiles the
// code once, then a small runner (RUNNER_SOURCE below) runs it against each
// test case with that test's own time and memory limits, and reports one
// result line per test. With stopOnFirstFailure the runner stops at the first
// test that does not pass, like contest judges do.
//
// What the participant's program can and cannot reach:
//  - The test inputs and expected-output hashes travel in the job's stdin,
//    which Judge0 keeps outside the sandbox while the code compiles, so an
//    `#include` cannot pull them in. The runner reads them into memory, closes
//    its stdin and gives each run only that test's input.
//  - Expected outputs are never sent: only a SHA-256 of each normalized
//    expected output, which the runner compares against.
//  - The runner marks itself non-dumpable, so a program running as the same
//    user cannot read its memory or open its stdout through /proc, and each
//    result line carries a per-job nonce the program never sees.
import { createHash, randomBytes } from 'node:crypto';
import { crc32 } from 'node:zlib';

import { LANGUAGE_TIME_BONUS, submitCode, type Judge0Result, type Judge0Submission } from '@/lib/judge0';
import { normalizeOutput } from './judge.service';

export const MULTI_FILE_LANGUAGE_ID = 89;

type LanguageProfile = {
  sourceFile: string;
  compile?: string;
  run: string[];
  env?: Record<string, string>;
};

// Commands copied from Judge0 1.13.1's own language definitions
// (GET /languages/:id), so programs build and run exactly as before.
const LANGUAGE_PROFILES: Record<string, LanguageProfile> = {
  c: {
    sourceFile: 'main.c',
    compile: '/usr/local/gcc-9.2.0/bin/gcc main.c',
    run: ['./a.out'],
  },
  cpp: {
    sourceFile: 'main.cpp',
    compile: '/usr/local/gcc-9.2.0/bin/g++ main.cpp',
    run: ['./a.out'],
    env: { LD_LIBRARY_PATH: '/usr/local/gcc-9.2.0/lib64' },
  },
  go: {
    sourceFile: 'main.go',
    compile: 'GOCACHE=/tmp/.cache/go-build /usr/local/go-1.13.5/bin/go build main.go',
    run: ['./main'],
  },
  java: {
    sourceFile: 'Main.java',
    compile: '/usr/local/openjdk13/bin/javac Main.java',
    run: ['/usr/local/openjdk13/bin/java', 'Main'],
  },
  javascript: {
    sourceFile: 'script.js',
    run: ['/usr/local/node-12.14.0/bin/node', 'script.js'],
  },
  python: {
    sourceFile: 'script.py',
    run: ['/usr/local/python-3.8.1/bin/python3', 'script.py'],
  },
};

// Memory the runner itself needs inside the sandbox, on top of the
// program's own limit.
const RUNNER_MEMORY_OVERHEAD_KB = 64_000;

// The job as a whole must stay within the maximums set in judge0.conf
// (MAX_CPU_TIME_LIMIT, MAX_WALL_TIME_LIMIT, MAX_MEMORY_LIMIT), or Judge0
// rejects it. Defaults are Judge0's own defaults.
function judge0Maximums() {
  const read = (name: string, fallback: number) => {
    const value = Number(process.env[name]);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  return {
    cpu: read('JUDGE0_MAX_CPU_TIME_LIMIT', 15),
    wall: read('JUDGE0_MAX_WALL_TIME_LIMIT', 20),
    memoryKb: read('JUDGE0_MAX_MEMORY_LIMIT', 512_000),
  };
}

export function isBundleLanguage(language: string): boolean {
  return language in LANGUAGE_PROFILES;
}

export interface BundleTest {
  input: string;
  expectedOutput?: string;
}

export interface BundleParams {
  sourceCode: string;
  language: string;
  tests: BundleTest[];
  /** Seconds of CPU per test case. */
  cpuTimeLimit?: number;
  /** Kilobytes per test case. */
  memoryLimit?: number;
  stopOnFirstFailure: boolean;
  /** 'all' returns every test's output (Run); 'failure' only the failing one's (Submit). */
  captureOutput: 'all' | 'failure';
}

export interface BundleJob {
  token: string;
  nonce: string;
  total: number;
}

export type BundleCaseStatus =
  | 'ACCEPTED'
  | 'WRONG_ANSWER'
  | 'EXECUTED'
  | 'TIME_LIMIT_EXCEEDED'
  | 'MEMORY_LIMIT_EXCEEDED'
  | 'RUNTIME_ERROR'
  | 'COMPILATION_ERROR'
  | 'SKIPPED';

export interface BundleCaseResult {
  index: number;
  status: BundleCaseStatus;
  timeMs: number;
  memoryKb: number;
  output?: string;
  stderr?: string;
  detail?: string;
}

export interface BundleOutcome {
  finished: boolean;
  judge0StatusId?: number;
  compileError?: string;
  cases: BundleCaseResult[];
}

function hashOutput(output: string): string {
  return createHash('sha256').update(normalizeOutput(output), 'utf8').digest('hex');
}

// A minimal ZIP writer (stored, no compression): Judge0 takes the program's
// files as a base64 ZIP, and these files are a few kilobytes.
function zipFiles(files: Record<string, string>): string {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content, 'utf8');
    const fileName = Buffer.from(name, 'utf8');
    const crc = crc32(data) >>> 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(fileName.length, 26);
    parts.push(local, fileName, data);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(fileName.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, fileName);

    offset += local.length + fileName.length + data.length;
  }

  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  const count = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);

  return Buffer.concat([...parts, directory, end]).toString('base64');
}

export function buildBundleSubmission(params: BundleParams): { submission: Judge0Submission; nonce: string } {
  const profile = LANGUAGE_PROFILES[params.language];
  if (!profile) throw new Error('Unsupported language');
  if (params.tests.length === 0) throw new Error('No test cases to run');

  const max = judge0Maximums();
  const memoryKb = params.memoryLimit || 128_000;
  const cpuPerTest = (params.cpuTimeLimit || 2.0) + (LANGUAGE_TIME_BONUS[params.language] ?? 0);
  const wallPerTest = cpuPerTest * 2 + 1;
  const nonce = randomBytes(16).toString('hex');
  const testCount = params.tests.length;

  // Room for each test's output in the job's own stdout, which Judge0 caps
  // at 1 MB by default.
  const outputCap =
    params.captureOutput === 'all' ? Math.max(1_000, Math.min(64_000, Math.floor(600_000 / testCount))) : 4_000;

  const manifest = {
    nonce,
    cmd: profile.run,
    env: profile.env ?? {},
    cpu: cpuPerTest,
    wall: wallPerTest,
    memKb: memoryKb,
    stop: params.stopOnFirstFailure,
    capture: params.captureOutput,
    outCap: outputCap,
    tests: params.tests.map((test) => ({
      in: test.input || '',
      h: test.expectedOutput === undefined ? null : hashOutput(test.expectedOutput),
    })),
  };

  const files: Record<string, string> = {
    [profile.sourceFile]: params.sourceCode,
    'runner.py': RUNNER_SOURCE,
    run: '/usr/local/python-3.8.1/bin/python3 -I -B runner.py\n',
  };
  if (profile.compile) files.compile = `${profile.compile}\n`;

  return {
    nonce,
    submission: {
      language_id: MULTI_FILE_LANGUAGE_ID,
      additional_files: zipFiles(files),
      stdin: JSON.stringify(manifest),
      // The runner stops a test once it passes its limit, but only at the
      // next whole second plus one (RLIMIT_CPU), so budget that per test.
      // Otherwise a few slow tests use up the job's time and the job is
      // stopped before the runner can report them.
      cpu_time_limit: Math.min(testCount * (Math.floor(cpuPerTest) + 2) + 1, max.cpu),
      wall_time_limit: Math.min(testCount * wallPerTest + 2, max.wall),
      memory_limit: Math.min(memoryKb + RUNNER_MEMORY_OVERHEAD_KB, max.memoryKb),
    },
  };
}

export async function startBundle(params: BundleParams): Promise<BundleJob> {
  const { submission, nonce } = buildBundleSubmission(params);
  const { token } = await submitCode(submission, false);
  return { token, nonce, total: params.tests.length };
}

// Stored in Submission.judge0.token, which held comma-separated per-test
// tokens before; the prefix tells the two formats apart.
const BUNDLE_REF_PREFIX = 'bundle:';

export function encodeBundleRef(job: BundleJob): string {
  return `${BUNDLE_REF_PREFIX}${job.token}:${job.nonce}:${job.total}`;
}

export function decodeBundleRef(ref: string): BundleJob | null {
  if (!ref.startsWith(BUNDLE_REF_PREFIX)) return null;
  const [token, nonce, total] = ref.slice(BUNDLE_REF_PREFIX.length).split(':');
  const count = Number(total);
  if (!token || !nonce || !Number.isInteger(count) || count < 1) return null;
  return { token, nonce, total: count };
}

const RUNNER_STATUS: Record<string, BundleCaseStatus> = {
  AC: 'ACCEPTED',
  WA: 'WRONG_ANSWER',
  OK: 'EXECUTED',
  TLE: 'TIME_LIMIT_EXCEEDED',
  MLE: 'MEMORY_LIMIT_EXCEEDED',
  RE: 'RUNTIME_ERROR',
};

const decodeBase64 = (value: string | null | undefined) =>
  value ? Buffer.from(value, 'base64').toString('utf-8') : '';

export function parseBundleResult(result: Judge0Result, job: BundleJob): BundleOutcome {
  const statusId = result.status?.id ?? 1;
  if (statusId <= 2) return { finished: false, cases: [] };

  if (statusId === 6) {
    const compileError =
      decodeBase64(result.compile_output) || decodeBase64(result.message) || 'Compilation Error';
    return {
      finished: true,
      judge0StatusId: statusId,
      compileError,
      cases: Array.from({ length: job.total }, (_, index) => ({
        index,
        status: 'COMPILATION_ERROR' as const,
        timeMs: 0,
        memoryKb: 0,
      })),
    };
  }

  const reported = new Map<number, BundleCaseResult>();
  let done = false;

  for (const line of decodeBase64(result.stdout).split('\n')) {
    if (!line) continue;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (parsed.n !== job.nonce) continue;
    if (parsed.done === true) {
      done = true;
      continue;
    }
    const index = Number(parsed.i);
    const status = RUNNER_STATUS[String(parsed.v)];
    if (!Number.isInteger(index) || index < 0 || index >= job.total || !status || reported.has(index)) continue;
    reported.set(index, {
      index,
      status,
      timeMs: Number(parsed.t) || 0,
      memoryKb: Number(parsed.m) || 0,
      output: typeof parsed.o === 'string' ? parsed.o : undefined,
      stderr: typeof parsed.e === 'string' ? parsed.e : undefined,
      detail: typeof parsed.x === 'string' ? parsed.x : undefined,
    });
  }

  // The runner reports tests in order and stops after a failure when asked
  // to. If it never finished, the job itself was stopped (its overall time
  // limit, or the program killing the runner): the first unreported test
  // gets the blame and the rest are skipped.
  const cases: BundleCaseResult[] = [];
  let blamed = done;
  for (let index = 0; index < job.total; index++) {
    const known = reported.get(index);
    if (known) {
      cases.push(known);
    } else if (!blamed) {
      blamed = true;
      cases.push({
        index,
        status: statusId === 5 ? 'TIME_LIMIT_EXCEEDED' : 'RUNTIME_ERROR',
        timeMs: 0,
        memoryKb: 0,
        stderr: decodeBase64(result.stderr) || undefined,
        detail:
          statusId === 5
            ? 'The run as a whole hit its time limit.'
            : decodeBase64(result.message) || result.status?.description || 'The run stopped unexpectedly.',
      });
    } else {
      cases.push({ index, status: 'SKIPPED', timeMs: 0, memoryKb: 0 });
    }
  }

  return { finished: true, judge0StatusId: statusId, cases };
}

// Runs inside the sandbox with Judge0's Python 3.8. Keep it compatible with
// 3.8 and free of backticks and "${" (it lives in a template literal).
const RUNNER_SOURCE = String.raw`
import hashlib, json, os, re, resource, signal, subprocess, sys, time

MEMORY_ERROR_MARKERS = (
    b"OutOfMemoryError", b"MemoryError", b"std::bad_alloc",
    b"heap out of memory", b"runtime: out of memory", b"Cannot allocate memory",
)


def normalize(data):
    text = data.decode("utf-8", "replace")
    lines = [line.rstrip() for line in re.split(r"\r?\n", text)]
    while lines and lines[-1] == "":
        lines.pop()
    return "\n".join(lines)


def hide_from_other_processes():
    # PR_SET_DUMPABLE = 4: /proc/<this pid>/mem and /fd become off limits to
    # the participant's program, which runs as the same user.
    try:
        import ctypes
        ctypes.CDLL(None).prctl(4, 0, 0, 0, 0)
    except Exception:
        pass


def read_limited(handle, limit):
    handle.seek(0)
    return handle.read(limit)


def run_one(manifest, test):
    cpu_limit = float(manifest["cpu"])
    wall_limit = float(manifest["wall"])
    mem_limit = int(manifest["memKb"])
    hard_cpu = int(cpu_limit) + 1

    with open("in.txt", "wb") as handle:
        handle.write(test["in"].encode("utf-8"))
    stdin = open("in.txt", "rb")
    os.unlink("in.txt")
    stdout = open("out.txt", "w+b")
    os.unlink("out.txt")
    stderr = open("err.txt", "w+b")
    os.unlink("err.txt")

    def limit_child():
        resource.setrlimit(resource.RLIMIT_CPU, (hard_cpu, hard_cpu + 1))

    env = dict(os.environ)
    env.update(manifest["env"])
    started = time.monotonic()
    proc = subprocess.Popen(
        manifest["cmd"], stdin=stdin, stdout=stdout, stderr=stderr, env=env,
        preexec_fn=limit_child, start_new_session=True, close_fds=True,
    )
    killed = False
    pause = 0.001
    while True:
        pid, status, usage = os.wait4(proc.pid, os.WNOHANG)
        if pid != 0:
            break
        if time.monotonic() - started > wall_limit:
            killed = True
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except OSError:
                pass
            pid, status, usage = os.wait4(proc.pid, 0)
            break
        time.sleep(pause)
        pause = min(pause * 1.5, 0.01)
    proc.returncode = 0  # reaped above; keep Popen from waiting again
    try:
        os.killpg(proc.pid, signal.SIGKILL)  # anything the program left running
    except OSError:
        pass
    stdin.close()

    cpu = usage.ru_utime + usage.ru_stime
    memory = usage.ru_maxrss
    err_bytes = read_limited(stderr, 64000)
    out_bytes = read_limited(stdout, 2 * 1024 * 1024)
    stdout.close()
    stderr.close()

    detail = None
    if killed:
        verdict = "TLE"
    elif os.WIFSIGNALED(status):
        sig = os.WTERMSIG(status)
        if sig == signal.SIGXCPU or (sig == signal.SIGKILL and cpu >= cpu_limit):
            verdict = "TLE"
        elif sig == signal.SIGKILL and memory >= mem_limit * 0.9:
            verdict = "MLE"
        elif sig == signal.SIGXFSZ:
            verdict, detail = "RE", "Output limit exceeded"
        elif any(marker in err_bytes for marker in MEMORY_ERROR_MARKERS):
            verdict = "MLE"  # e.g. C++ std::bad_alloc ends in SIGABRT
        else:
            verdict = "RE"
            try:
                detail = "Killed by signal " + signal.Signals(sig).name
            except ValueError:
                detail = "Killed by signal %d" % sig
    elif cpu > cpu_limit:
        verdict = "TLE"
    elif memory > mem_limit:
        verdict = "MLE"
    elif os.WEXITSTATUS(status) != 0:
        if any(marker in err_bytes for marker in MEMORY_ERROR_MARKERS):
            verdict = "MLE"
        else:
            verdict, detail = "RE", "Exited with code %d" % os.WEXITSTATUS(status)
    elif test["h"] is None:
        verdict = "OK"
    else:
        actual = hashlib.sha256(normalize(out_bytes).encode("utf-8")).hexdigest()
        verdict = "AC" if actual == test["h"] else "WA"

    if verdict == "MLE" and detail is None:
        detail = "Memory limit exceeded"
    return verdict, cpu, memory, out_bytes, err_bytes, detail


def main():
    manifest = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    os.close(0)
    os.open(os.devnull, os.O_RDONLY)
    hide_from_other_processes()
    try:
        os.unlink("runner.py")
    except OSError:
        pass

    nonce = manifest["nonce"]
    out_cap = int(manifest["outCap"])

    def emit(line):
        line["n"] = nonce
        sys.stdout.write(json.dumps(line) + "\n")
        sys.stdout.flush()

    for index, test in enumerate(manifest["tests"]):
        verdict, cpu, memory, out_bytes, err_bytes, detail = run_one(manifest, test)
        line = {"i": index, "v": verdict, "t": int(cpu * 1000), "m": int(memory)}
        passed = verdict in ("AC", "OK")
        if manifest["capture"] == "all" or not passed:
            line["o"] = out_bytes[:out_cap].decode("utf-8", "replace")
            line["e"] = err_bytes[:4000].decode("utf-8", "replace")
        if detail:
            line["x"] = detail
        emit(line)
        if manifest["stop"] and not passed:
            break
    emit({"done": True})


main()
`;
