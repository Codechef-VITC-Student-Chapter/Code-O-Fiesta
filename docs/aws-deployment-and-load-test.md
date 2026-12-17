# AWS deployment and 100-participant load test

This report covers moving Code-O-Fiesta from Google Cloud to AWS, the
problems we hit on the way and how each was fixed, and the load test that
shows the platform handles 100 participants once Judge0 has enough CPU.

It is also the runbook: section 6 says how to build the servers again,
section 7 what to do on contest day and after.

## 1. Summary

- **The platform handles 100 participants** with one Judge0 main server and
  three Judge0 workers (8 vCPUs for judging). In an 11-minute test, no
  request failed, no Run was left "pending", 95% of Runs answered within
  2.5 s and a Submit reached its verdict in 1.7 s on average.
- **Judge0 CPU is the only bottleneck.** With a single 2-vCPU Judge0
  server, the same test failed: Judge0 sat at 100% CPU, 38% of Runs were
  left "pending" and Submits waited 38 s on average. The app server and
  MongoDB were never the limit.
- **Adding workers needs no app change.** Workers take jobs from the main
  Judge0 server's queue, so the app keeps talking to one Judge0 address.
- **Setup is now scripted.** Four scripts set up a Judge0 server, a Judge0
  worker and the app server; three more create, extend and delete the
  whole AWS setup from AWS CloudShell.
- **Seven problems found during setup are fixed** in the scripts and the
  repository (section 4), so the next deployment avoids them.

## 2. Setup that was tested

All servers ran Ubuntu 24.04 in AWS `ap-southeast-2` (Sydney), in one VPC.
The contest itself will use `ap-south-1` (Mumbai); the scripts work the
same in any region.

```
                 participants (HTTPS)
                          │
                ┌─────────▼─────────┐
                │      App VM       │  m7i-flex.large (2 vCPU, 8 GB)
                │ Caddy → Next.js   │  Caddy serves HTTPS with an automatic
                │ MongoDB (Docker)  │  certificate; app and MongoDB in Docker
                └─────────┬─────────┘
                          │ port 2358, private network only
                ┌─────────▼─────────┐
                │  Judge0 main VM   │  c7i-flex.large (2 vCPU, 4 GB)
                │ API, Postgres,    │  Judge0 1.13.1
                │ Redis, workers    │
                └──▲──────▲──────▲──┘
       Postgres 5432, Redis 6379, from the workers' security group only
         ┌─────────┘      │      └─────────┐
   ┌─────┴─────┐    ┌─────┴─────┐    ┌─────┴─────┐
   │ worker 1  │    │ worker 2  │    │ worker 3  │  c7i-flex.large each,
   └───────────┘    └───────────┘    └───────────┘  Judge0 workers only
```

| VM | Type | Role |
|---|---|---|
| App | m7i-flex.large, 30–40 GB disk | Website, API, MongoDB, Caddy |
| Judge0 main | c7i-flex.large, 30 GB disk | Judge0 API, its Postgres and Redis, and its own workers |
| Judge0 worker × 3 | c7i-flex.large, 30 GB disk | Judge0 workers only |

Network rules (AWS security groups):

| VM | Open to |
|---|---|
| App | SSH 22, HTTP 80, HTTPS 443 from anywhere |
| Judge0 main | SSH 22; port 2358 from the app's group only; 5432 and 6379 from the workers' group only |
| Workers | SSH 22 |

Judge0 is never reachable from the internet. The app uses its private IP
and an auth token.

## 3. Why workers, not several separate Judge0 servers

We considered running five or six independent Judge0 servers behind a load
balancer and rejected it. The app sends a job, stores Judge0's token, and
later asks Judge0 for the result by that token
([src/lib/judge0.ts](../src/lib/judge0.ts)). Each Judge0 server keeps its
own database, so a result request that reaches a different server than the
one that took the job finds nothing, and the submission stays "pending".
Making that work would need code changes in the judging path right before
the event.

Judge0 is already split into an API server and workers that share one
queue (Redis) and one database (Postgres), and the workers can run on other
machines. Adding worker VMs adds judging CPU with no app change. The cost is
a single point of failure: if the main Judge0 VM goes down, judging stops
until it is back (its containers restart on their own after a reboot).

## 4. Problems found during setup, and the fixes

| # | Problem | Cause | Fix |
|---|---|---|---|
| 1 | Judge0 can't run sandboxes on new Ubuntu | Judge0 1.13.1 needs cgroup v1; Ubuntu 22.04+ boots with cgroup v2, and Ubuntu 26.04 can't use v1 at all | `judge0-setup.sh` switches the VM to cgroup v1 and reboots. Use Ubuntu 22.04 or 24.04; the script refuses to continue on 26.04 |
| 2 | AWS refused to launch Ubuntu 22.04 | On the AWS Free plan only "Free tier eligible" images can be used; the only 22.04 image offered was a paid SQL Server one | Use Ubuntu 24.04 (free tier eligible, still supports cgroup v1) |
| 3 | Judge0 API restarted in a loop ("Connection refused" to Postgres) | `judge0.conf` was made readable by root only, but Judge0's containers read it as a non-root user, got no settings, and looked for Postgres on `localhost` | Make it readable (`chmod 644`), set the Postgres and Redis ports explicitly, and recreate the containers on every run |
| 4 | App Docker build failed at `npm ci` | `package-lock.json` lacked `@types/trusted-types` (an optional dependency of `dompurify`); the npm in the `node:24-slim` image (11.21) requires it, the local npm (11.6) did not add it | Regenerated the lock file with npm 11.21 |
| 5 | App build failed: "no space left on device" | The default 8 GB disk is too small: Ubuntu, a 2 GB swap file, the images and three copies of `node_modules` in the build need 10–12 GB | Use a 30 GB disk. An existing disk can be grown: resize the volume in AWS, then `growpart` and `resize2fs` |
| 6 | SSH from the browser timed out | The security group allowed SSH from "My IP" only; the browser terminal connects from AWS's addresses, and a home IP can change or go through a VPN | Allow SSH from anywhere while setting up (key login only), or SSH from a laptop |
| 7 | Rerunning `app-setup.sh` would drop extra HTTPS sites | The script rewrote the whole Caddy config | Extra sites (for example a public Grafana) go in `/etc/caddy/sites/*.caddy`, which the script keeps and imports |

## 5. Load test

### Method

The test uses [loadtest/k6-participants.js](../loadtest/k6-participants.js),
described in [loadtest/README.md](../loadtest/README.md). It loads 18
practice problems with 15 test cases each and 50 test teams (100 users).
Each simulated participant logs in, picks a Round 1 path, then repeats:
the IDE's background requests, a pause to "think", a Run on the examples,
and a Submit about one time in three, waiting for the verdict. The
language mix is 50% Python, 35% C++ and 15% Java, and 70% of the code sent
is correct.

The **steady** profile ramps up to 100 users over 2 minutes, holds for
8 minutes, then ramps down: 11 minutes in all. k6 ran on the app VM and
reached the site through its own HTTPS address.

Pass criteria, checked by k6:

| Check | Target |
|---|---|
| `http_req_failed` | under 1% of requests fail |
| `run_pending` | under 1% of Runs show "pending" (Judge0 too slow) |
| `http_req_duration{name:run}` p95 | 95% of Runs answer within 10 s |
| `checks` | over 99% of logins, Runs and Submits work |

### Results

Three runs on 15 December 2026:

| | Smoke test | Before: 1 Judge0 VM | **After: main + 3 workers** |
|---|---|---|---|
| Users, profile | 4, burst | 100, steady | **100, steady** |
| Judging vCPUs | 2 | 2 | **8** |
| Requests | 82 | 8,587 | **9,962** |
| Failed requests | 0% | 4.61% ✗ | **0.00%** ✓ |
| Runs left "pending" | 0 of 12 | 145 of 382 (37.95%) ✗ | **0 of 1,994** ✓ |
| Run response, p95 | 1.56 s | 60 s (timed out) ✗ | **2.51 s** ✓ |
| Run response, average | 0.92 s | 42.6 s | **1.08 s** |
| Submit to verdict, average | 1.4 s | 37.8 s | **1.73 s** |
| Submit to verdict, max | 2.1 s | 98 s | **6.2 s** |
| Checks passed | 26 of 26 | 809 of 1,120 (72%) ✗ | **2,797 of 2,797 (100%)** ✓ |
| Completed iterations | 12 | 674 | **1,989** |
| Judge0 main CPU | low | 100% for the whole test | shared with 3 workers |

The "before" run failed every target; the "after" run passed every one.

### What the numbers show

- **Judge0 was CPU-bound.** In the "before" run, the AWS CPU graph of the
  Judge0 VM stayed at 100%. Judge0's worker count (`COUNT`, left at its
  default) already kept both vCPUs busy, so more workers on the same VM
  could not help; only more CPUs could.
- **Throughput rose about four times.** Judge0 finished about 600 jobs
  (Runs plus Submits) in the "before" run and about 2,600 in the "after"
  run, in the same 11 minutes: roughly 0.9 against 3.8 jobs per second,
  in line with going from 2 to 8 vCPUs.
- **The app server was never the problem.** Requests that don't involve
  Judge0 answered in milliseconds in both runs (median 18 ms and 5 ms).
- **Participants also do more.** Because answers came back quickly, the
  simulated participants completed three times as many iterations in the
  "after" run, so it put more load on the system than the run that failed.
- **`cooldown_hits` is expected.** It counts Submits refused by the app's
  own cooldown between submissions (15 and 81 in the two 100-user runs).

### Capacity guide

| Participants | Judge0 setup | Judging vCPUs |
|---|---|---|
| up to about 30 | main only | 2 |
| about 30–70 | main + 2 workers | 6 |
| about 70–100 | **main + 3 workers (tested)** | **8** |
| over 100 | add workers and test again | 10+ |

Only the last tested row is measured; the others are estimates from the
two 100-user runs. Each worker takes about 10 minutes to add (section 6).

### Not yet tested

- The **burst** profile with 100 users (everyone runs and submits at the
  same moment, as at a round start):
  `~/k6run.sh -e USERS=100 -e PROFILE=burst`.
- **Rounds 2 and 3.** The load test plays Round 1 only.
- **`aws-launch.sh` and `aws-teardown.sh`** have not yet been run end to
  end. `aws-add-workers.sh` has: it added the three workers used here.

## 6. Building the servers

All scripts are in [scripts/deploy/](../scripts/deploy/).

| Script | Runs on | Does |
|---|---|---|
| `judge0-setup.sh` | Judge0 main VM | Installs Judge0 1.13.1 (switching to cgroup v1 and rebooting first); `--with-workers` lets worker VMs join |
| `judge0-worker-setup.sh` | each worker VM | Runs Judge0 workers only, on the main VM's queue |
| `app-setup.sh` | app VM | Installs Docker and Caddy, clones the code, writes `.env`, builds and starts the app, sets up HTTPS |
| `aws-launch.sh` | AWS CloudShell | Creates the whole setup (security groups, main, workers, app, Elastic IP); every VM sets itself up |
| `aws-add-workers.sh` | AWS CloudShell | Adds workers to a Judge0 main VM that is already running |
| `aws-teardown.sh` | AWS CloudShell | Deletes what the two scripts above created |

### Option A: everything from CloudShell

In the AWS console, pick the region, create the key pair there
(EC2 → Key pairs), open CloudShell, then:

```bash
git clone --branch feature/monitoring-registration-assistant https://github.com/Yashwantgokul/Code-O-Fiestamod.git
KEY_NAME=<key pair> DOMAIN=<site domain> WORKERS=3 bash Code-O-Fiestamod/scripts/deploy/aws-launch.sh
```

It prints the app's IP: point the domain at it. Each VM logs its setup to
`/var/log/codeofiesta-setup.log` and is done when the log ends with
`SETUP FINISHED`, about 15–20 minutes later.

### Option B: by hand, then add workers

1. Launch the Judge0 VM and the app VM (Ubuntu 24.04, 64-bit x86, 30 GB
   disk, types as in section 2). Allow port 2358 into the Judge0 VM from
   the app VM's security group.
2. On the Judge0 VM: `sudo bash judge0-setup.sh --with-workers`, twice
   (the first run reboots). It prints `JUDGE0_API_URL`,
   `JUDGE0_AUTH_TOKEN` and the values for workers.
3. On the app VM: `sudo bash app-setup.sh`, giving the domain and the two
   Judge0 values.
4. In CloudShell:
   `KEY_NAME=<key> MAIN_IP=<Judge0 private IP> REDIS_PASSWORD=<…> POSTGRES_PASSWORD=<…> WORKERS=3 bash aws-add-workers.sh`

### After either option

- Check that the workers joined: on the Judge0 main VM, the Redis client
  list shows one connection per worker IP.
- Create admins: `scripts/make-admins.ts` creates several at once and
  prints their generated passwords.
- Run the judge self-test (`scripts/judge-selftest.ts`, should end with
  `43/43 checks passed`) and the load test.
- Fill in `SMTP_*`, `MAIL_FROM` and `GEMINI_ADMIN_TEST_KEY` in
  `/opt/codeofiesta/.env`, then `sudo docker compose up -d`.

## 7. Contest day and after

**Before the contest:**

1. Remove the load-test data, or practice problems reach real teams and
   test teams appear on the leaderboard:
   ```bash
   cd /opt/codeofiesta
   sudo docker compose exec app node --import tsx scripts/loadtest-users.ts cleanup
   sudo docker compose exec app node --import tsx scripts/loadtest-problems-cleanup.ts
   ```
2. In the admin panel, restart Round 1 and check that only real problems
   are active.

**During the contest:** keep every VM running. Don't stop, reboot or
rebuild anything, don't rerun the setup scripts, and don't run k6.

**After the contest:**

1. Back up the database before deleting anything:
   ```bash
   cd /opt/codeofiesta
   sudo docker compose exec -T mongo mongodump --archive --gzip > ~/contest-backup.gz
   ```
   and copy the file off the server.
2. Delete the workers: `NAME=codeofiesta-workers bash aws-teardown.sh`.
   This also removes the rules that let them into the Judge0 main VM.
3. Stop or terminate the app and Judge0 VMs, and release the app's
   Elastic IP, which AWS charges for while it isn't attached to a running VM.

## 8. Cost

On-demand prices, approximate:

| Setup | Per hour | 10 hours |
|---|---|---|
| App + Judge0 main | about $0.20 | about $2 |
| App + Judge0 main + 3 workers | about $0.45–0.50 | about $5 |

Add a few cents a day for each disk and, while a VM is stopped, for its
Elastic IP. A forgotten setup of five VMs costs about $350 a month, so set
a budget alert (Billing → Budgets) and delete what you no longer need.

## Appendix: k6 before and after

Both runs used the same command, data and app server, on 15 December 2026:

```bash
~/k6run.sh -e USERS=100 -e PROFILE=steady -e HOLD=8m
```

The only change between them was adding three Judge0 worker VMs.

### Every k6 metric, side by side

| k6 metric | Before: 1 Judge0 VM (2 vCPU) | After: main + 3 workers (8 vCPU) | Change |
|---|---|---|---|
| **Thresholds** | | | |
| `checks` rate > 99% | ✗ 72.23% | ✓ 100.00% | passes |
| `http_req_duration{name:run}` p95 < 10 s | ✗ 1m0s | ✓ 2.51 s | 24× faster |
| `http_req_failed` rate < 1% | ✗ 4.61% | ✓ 0.00% | passes |
| `run_pending` rate < 1% | ✗ 37.95% | ✓ 0.00% | passes |
| **Checks** | | | |
| `checks_total` | 1,120 | 2,797 | 2.5× more |
| `checks_succeeded` | 809 (72.23%) | 2,797 (100%) | |
| `checks_failed` | 311 (27.76%) | 0 (0%) | |
| login ok | ✓ | ✓ | |
| questions ok | ✓ | ✓ | |
| run ok | ✗ 55% (382 ✓ / 309 ✗) | ✓ 100% | |
| submit ok | ✗ 99% (227 ✓ / 2 ✗) | ✓ 100% | |
| **Judging** | | | |
| `run_pending` | 145 of 382 | 0 of 1,994 | |
| `submit_to_verdict` avg | 37.82 s | 1.73 s | 22× faster |
| `submit_to_verdict` median | 37.31 s | 1.08 s | 35× faster |
| `submit_to_verdict` p90 | 57.11 s | 3.09 s | |
| `submit_to_verdict` p95 | 1m1s | 3.13 s | |
| `submit_to_verdict` max | 1m38s | 6.16 s | |
| `verdicts` | 214 (0.31/s) | 602 (0.88/s) | 2.8× more |
| `cooldown_hits` | 15 | 81 | more Submits made |
| **HTTP** | | | |
| `http_reqs` | 8,587 (12.47/s) | 9,962 (14.49/s) | |
| `http_req_failed` | 396 of 8,587 | 0 of 9,962 | |
| `http_req_duration` avg | 3.8 s | 227.01 ms | |
| `http_req_duration` median | 17.86 ms | 4.89 ms | |
| `http_req_duration` p90 | 993.06 ms | 868.95 ms | |
| `http_req_duration` p95 | 32.57 s | 1.48 s | |
| `http_req_duration` max | 1m0s | 4.56 s | |
| Run (`{name:run}`) avg | 42.57 s | 1.08 s | 39× faster |
| Run (`{name:run}`) median | 55.38 s | 868.92 ms | |
| Run (`{name:run}`) p90 | 1m0s | 2.08 s | |
| Run (`{name:run}`) max | 1m0s | 4.56 s | |
| **Execution** | | | |
| `iterations` | 674 (0.98/s) | 1,989 (2.89/s) | 3× more |
| `iteration_duration` avg | 1m22s | 29.23 s | |
| `iteration_duration` max | 3m13s | 50.16 s | |
| interrupted iterations | 61 | 8 | |
| `vus_max` | 100 | 100 | |
| **Network** | | | |
| `data_received` | 3.4 MB | 4.8 MB | |
| `data_sent` | 907 kB | 1.5 MB | |

In the "before" run, Runs waited so long in Judge0's queue that many hit
k6's default 60-second request timeout, which is why the Run times stop at
exactly 1m0s. The failed requests and the failed `run ok` checks are
those same timed-out Runs: one cause, Judge0 out of CPU.

### Charts

Seconds; lower is better.

```mermaid
xychart-beta
    title "Run response time, p95 (seconds)"
    x-axis ["Before (2 vCPU)", "After (8 vCPU)"]
    y-axis "seconds" 0 --> 60
    bar [60, 2.51]
```

```mermaid
xychart-beta
    title "Submit to verdict, average (seconds)"
    x-axis ["Before (2 vCPU)", "After (8 vCPU)"]
    y-axis "seconds" 0 --> 40
    bar [37.82, 1.73]
```

```mermaid
xychart-beta
    title "Runs left pending (%)"
    x-axis ["Before (2 vCPU)", "After (8 vCPU)"]
    y-axis "percent" 0 --> 40
    bar [37.95, 0]
```

Higher is better:

```mermaid
xychart-beta
    title "Work completed in 11 minutes"
    x-axis ["Iterations", "Verdicts", "Checks passed"]
    y-axis "count" 0 --> 3000
    bar [674, 214, 809]
    bar [1989, 602, 2797]
```

In the last chart, the first bar of each pair is "before" and the second
is "after".

### Raw k6 output: before (1 Judge0 VM)

```text
  █ THRESHOLDS

    checks
    ✗ 'rate>0.99' rate=72.23%

    http_req_duration{name:run}
    ✗ 'p(95)<10000' p(95)=1m0s

    http_req_failed
    ✗ 'rate<0.01' rate=4.61%

    run_pending
    ✗ 'rate<0.01' rate=37.95%


  █ TOTAL RESULTS

    checks_total.......: 1120   1.626015/s
    checks_succeeded...: 72.23% 809 out of 1120
    checks_failed......: 27.76% 311 out of 1120

    ✓ login ok
    ✓ questions ok
    ✗ run ok
      ↳  55% — ✓ 382 / ✗ 309
    ✗ submit ok
      ↳  99% — ✓ 227 / ✗ 2

    CUSTOM
    cooldown_hits..................: 15     0.021777/s
    run_pending....................: 37.95% 145 out of 382
    submit_to_verdict..............: avg=37.82s min=1.04s    med=37.31s  max=1m38s  p(90)=57.11s   p(95)=1m1s
    verdicts.......................: 214    0.310685/s

    HTTP
    http_req_duration..............: avg=3.8s   min=2.23ms   med=17.86ms max=1m0s   p(90)=993.06ms p(95)=32.57s
      { expected_response:true }...: avg=1.4s   min=2.23ms   med=17.44ms max=59.92s p(90)=359.7ms  p(95)=1.25s
      { name:run }.................: avg=42.57s min=435.08ms med=55.38s  max=1m0s   p(90)=1m0s     p(95)=1m0s
    http_req_failed................: 4.61%  396 out of 8587
    http_reqs......................: 8587   12.466595/s

    EXECUTION
    iteration_duration.............: avg=1m22s  min=17.59s   med=1m21s   max=3m13s  p(90)=2m11s    p(95)=2m20s
    iterations.....................: 674    0.978512/s
    vus............................: 1      min=0           max=100
    vus_max........................: 100    min=100         max=100

    NETWORK
    data_received..................: 3.4 MB 5.0 kB/s
    data_sent......................: 907 kB 1.3 kB/s

running (11m28.8s), 000/100 VUs, 674 complete and 61 interrupted iterations
participants ✓ [ 100% ] 000/100 VUs  11m0s
level=error msg="thresholds on metrics 'checks, http_req_duration{name:run}, http_req_failed, run_pending' have been crossed"
```

### Raw k6 output: after (main + 3 workers)

```text
  █ THRESHOLDS

    checks
    ✓ 'rate>0.99' rate=100.00%

    http_req_duration{name:run}
    ✓ 'p(95)<10000' p(95)=2.51s

    http_req_failed
    ✓ 'rate<0.01' rate=0.00%

    run_pending
    ✓ 'rate<0.01' rate=0.00%


  █ TOTAL RESULTS

    checks_total.......: 2797    4.067766/s
    checks_succeeded...: 100.00% 2797 out of 2797
    checks_failed......: 0.00%   0 out of 2797

    ✓ login ok
    ✓ questions ok
    ✓ run ok
    ✓ submit ok

    CUSTOM
    cooldown_hits..................: 81     0.117801/s
    run_pending....................: 0.00%  0 out of 1994
    submit_to_verdict..............: avg=1.73s    min=1.03s    med=1.08s    max=6.16s  p(90)=3.09s    p(95)=3.13s
    verdicts.......................: 602    0.875508/s

    HTTP
    http_req_duration..............: avg=227.01ms min=2.07ms   med=4.89ms   max=4.56s  p(90)=868.95ms p(95)=1.48s
      { expected_response:true }...: avg=227.01ms min=2.07ms   med=4.89ms   max=4.56s  p(90)=868.95ms p(95)=1.48s
      { name:run }.................: avg=1.08s    min=428.88ms med=868.92ms max=4.56s  p(90)=2.08s    p(95)=2.51s
    http_req_failed................: 0.00%  0 out of 9962
    http_reqs......................: 9962   14.488054/s

    EXECUTION
    iteration_duration.............: avg=29.23s   min=15.5s    med=29.16s   max=50.16s p(90)=39.18s   p(95)=42.61s
    iterations.....................: 1989   2.892666/s
    vus............................: 1      min=0         max=100
    vus_max........................: 100    min=100       max=100

    NETWORK
    data_received..................: 4.8 MB 7.0 kB/s
    data_sent......................: 1.5 MB 2.2 kB/s

running (11m27.6s), 000/100 VUs, 1989 complete and 8 interrupted iterations
participants ✓ [ 100% ] 000/100 VUs  11m0s
```
