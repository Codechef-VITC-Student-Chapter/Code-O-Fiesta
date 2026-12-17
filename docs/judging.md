# How code is judged

This page explains how Run and Submit send code to Judge0. It covers why we
moved to **compile-once judging**, how it works, and what to configure on the
servers.

## In short

| | Before | Now |
|---|---|---|
| Judge0 jobs per Submit | one per test case (20 tests = 20 jobs) | **one** |
| Compiles per Submit | one per test case | **one** |
| After a failing test | every remaining test still ran | **stops** (contest-style short circuit) |
| Run (examples) | one job per example | one job, all examples run |
| Run (custom input) | one job | unchanged |
| Memory Limit Exceeded | never shown (reported as Runtime Error) | shown as its own verdict |
| How long Run waits for Judge0 | 10 s | 20 s |

## Why we changed it

The 100-participant k6 load test (`loadtest/k6-participants.js`) showed Judge0
is the bottleneck. With the demo problems, at about 2.7 Runs and 0.8 Submits
per second:

- 0 of 10,530 requests failed, and the app and MongoDB had plenty of headroom;
- but Judge0's queue grew to about 65 jobs, **10.6% of Runs** waited past the
  10 s limit and showed "pending", and Submit took up to **24 s** to reach a
  verdict.

The demo problems have only 2 test cases each. The contest will have 15 to 20.
Every test case was a separate Judge0 job, and every job compiled the program
again, so a 20-test Submit meant 20 compiles. For C++ and Java, compiling
(and starting the JVM) takes far longer than running a typical solution.
The same load with real problems would have queued Submits for minutes.

Contest judges compile once and run all tests against that build. That's what
this change does.

## How it works

Each Run (examples mode) or Submit becomes **one Judge0 job** using Judge0's
"Multi-file program" language (id 89). The app builds the job in
[`src/app/api/_services/judge-bundle.ts`](../src/app/api/_services/judge-bundle.ts):

1. **Files (a ZIP in `additional_files`):** the participant's source file, a
   `compile` script with the same compiler command Judge0 normally uses for
   that language, a `run` script, and `runner.py`.
2. **Judge0 compiles once.** If compilation fails, Judge0 reports a
   Compilation Error for the whole job and nothing runs.
3. **`runner.py` runs the program once per test case**, inside the same
   sandbox. Each test gets its own input and its own time and memory limits.
   For each test, the runner prints one result line: verdict, CPU time,
   memory, and for a failing test its output and error text.
4. **Short circuit:** on Submit the runner stops at the first test that
   doesn't pass. On Run it runs every example, so participants see each
   example's output.
5. **The app reads the result lines.** For a Submit,
   `GET /api/submissions/:id` turns them into the verdict, tests passed and
   points, exactly as before.

The compiler and run commands are copied from Judge0 1.13.1's own language
definitions (`GET /languages/:id`), so code builds and runs the same way as
before: C, C++, Java, Python, JavaScript and Go.

### How each verdict is decided

| Verdict | When |
|---|---|
| Compilation Error | the `compile` script fails (Python and JavaScript have no compile step, so a syntax error shows as a Runtime Error, as before) |
| Time Limit Exceeded | the test used more CPU time than its limit, or ran past its wall-clock limit (CPU limit × 2 + 1 s) |
| Memory Limit Exceeded | peak memory went over the limit, the program was killed for using too much memory, or it failed with an out-of-memory error (`std::bad_alloc`, `OutOfMemoryError`, `MemoryError`, and so on) |
| Runtime Error | the program crashed or exited with a non-zero code |
| Wrong Answer | it exited normally but the output didn't match |
| Accepted | it exited normally and the output matched |
| Not Run | Submit only: a test after the first failure |

Outputs are compared the same way as before on Run: trailing spaces on each
line and trailing blank lines are ignored. Submit used to rely on Judge0's own
comparison; it now uses this one too.

Java keeps its extra 2 s of CPU per test for JVM start-up
(`LANGUAGE_TIME_BONUS` in `src/lib/judge0.ts`).

### Scoring with the short circuit

Every round gives partial credit: points = tests passed ÷ total tests. With
the short circuit, only the tests **before the first failure** count as
passed. For example, a solution that fails test 3 of 20 gets credit for
tests 1–2, even if it would have passed tests 4–20. We chose this on purpose
(it's how Codeforces-style judges work, and it saves the most Judge0 time).
Visible test cases run first, then hidden ones.

### Keeping hidden tests hidden

The participant's program runs in the same sandbox as the runner, as the same
user, so the design makes sure it can't read the tests or fake a result:

- **Inputs travel in the job's stdin, not as files.** Judge0 keeps stdin
  outside the sandbox while the code compiles, so an `#include` can't pull
  the inputs into a compile error. The runner reads stdin into memory, then
  closes it.
- **Expected outputs are never sent.** Only a SHA-256 hash of each normalized
  expected output is sent, and the runner compares against the hash.
- **Each run sees only its own input.** The runner writes it to a file, opens
  it, and deletes the file before starting the program. It also deletes
  `runner.py` before running anything.
- **The runner hides itself** (`PR_SET_DUMPABLE`), so the program can't read
  the runner's memory or write to its output through `/proc`.
- **Every result line carries a per-job random nonce** that the program never
  sees, so printed fake result lines are ignored.

`scripts/judge-selftest.ts` includes a program that tries all of the above
and fails the check if any of it works.

## Configuration

A Submit's tests share one Judge0 job, so the job's limits must cover all its
tests: roughly *tests × per-test limit*. Judge0 rejects any job above the
maximums in its `judge0.conf`. Its defaults (15 s CPU, 20 s wall clock) are
too low for 15–20 tests.

**On the Judge0 server**, in `judge0.conf`, then restart Judge0
(`docker compose up -d`):

```
MAX_CPU_TIME_LIMIT=60
MAX_WALL_TIME_LIMIT=90
```

**On the app server**, in `.env` (passed to the app by `docker-compose.yml`),
then rebuild the app. These values must match `judge0.conf`:

```
JUDGE0_MAX_CPU_TIME_LIMIT=60
JUDGE0_MAX_WALL_TIME_LIMIT=90
JUDGE0_MAX_MEMORY_LIMIT=512000
```

If these are not set, the app uses Judge0's defaults (15 / 20 / 512000).
Small problems still work with them, but slow solutions with many tests stop
partway with a time limit.

The job also gets 64 MB on top of the problem's memory limit for the runner
itself. Judge0 must run with its default cgroup memory limits
(`ENABLE_PER_PROCESS_AND_THREAD_MEMORY_LIMIT=false`). Per-process memory
limits break Java's JVM, in this mode and in the old one alike.

## Checking it

**Judge self-test.** This sends every verdict in every language to the Judge0
in `JUDGE0_API_URL` and prints the results. It creates nothing in the
database:

```bash
docker compose exec app node --import tsx scripts/judge-selftest.ts
# or only some languages:
docker compose exec app node --import tsx scripts/judge-selftest.ts cpp java
```

It should end with `43/43 checks passed`. Run it after any change to Judge0 or
to `judge-bundle.ts`.

**Load test.** `loadtest/k6-participants.js` with the "Code-O-Fiesta Load
Test (k6)" Grafana dashboard. Compare the `run_pending` and
`submit_to_verdict` lines with the numbers above.

## Compatibility notes

- Submissions store a single reference (`bundle:<token>:<nonce>:<tests>`) in
  `judge0.token`, where they used to store comma-separated per-test tokens.
  The verdict route still reads the old format, so submissions made before
  the update finish normally.
- Per-test time and memory are now measured by the runner, not by Judge0.
  They are accurate to about a millisecond, which is fine for limits of a
  second or more.
- Run with custom input is still a plain single Judge0 job.
