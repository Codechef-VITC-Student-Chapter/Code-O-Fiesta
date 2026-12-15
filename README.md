# Code-O-Fiesta

**The Ultimate Competitive Programming Relay.** A contest platform for
TechnoVIT: teams of two play three rounds, each with its own rules, write
and run code in the browser, and climb one shared leaderboard.

Code is judged by a self-hosted [Judge0](https://judge0.com). The platform
has been load-tested with 100 simulated participants
([report](docs/aws-deployment-and-load-test.md)).

## Contents

- [The rounds](#the-rounds)
- [Features](#features)
- [How it fits together](#how-it-fits-together)
- [Running it locally](#running-it-locally)
- [Configuration](#configuration)
- [Commands and scripts](#commands-and-scripts)
- [Deploying](#deploying)
- [Testing](#testing)
- [Project layout](#project-layout)
- [Docs](#docs)

## The rounds

Each round lasts 60 minutes by default
([src/config/rounds.ts](src/config/rounds.ts)). Admins start, pause and
restart rounds from the admin panel.

| Round | Format | How it plays |
|---|---|---|
| **1** | Standard | The team picks one of four paths: Triangle (math and numbers), Circle (strings), Square (arrays and logic) or Star (loops and patterns). They get 3 problems on that topic, solved in any order. |
| **2** | Blind relay | Member 1 starts with the problem in view (15 minutes), then Member 2 takes over without seeing the statement (25 minutes). Only Member 2 submits, and comments in the code are not allowed. |
| **3** | Constraints | Solve for base points (50) and earn bonuses: **Ouroboros** (+30, recursion and no loops), **Short & Sweet** (+20, under a line limit) and **One-Shot Wonder** (+40, accepted on the first Submit). |

Every round gives partial credit: points scale with the share of test cases
passed. See [How code is judged](docs/judging.md).

## Features

**For participants**

- In-browser editor (Monaco) for C, C++, Java, Python, JavaScript and Go.
- **Run** against the examples or custom input; **Submit** against all
  test cases, with verdicts: Accepted, Wrong Answer, Time Limit Exceeded,
  Memory Limit Exceeded, Runtime Error, Compilation Error.
- A hint assistant powered by Gemini, using the participant's own key
  (encrypted at rest).
- A live leaderboard and a results page.

**For admins** (at `/admin`)

- Stage control: start, pause, restart and finish each round.
- Team registration, with login credentials emailed to participants.
- Question import and management, including Round 3 constraints.
- Integrity monitoring: tab switches, device changes and an activity list,
  with the option to sign a participant out of an old device.
- Assistant settings and usage.

**Contest safeguards**

- Round pages refuse phones and tablets and ask participants to switch to a
  laptop.
- A team can only Run or Submit its own assigned problems.
- Hidden test cases never reach the participant's program: inputs travel
  through stdin and expected outputs are compared by hash
  ([details](docs/judging.md#keeping-hidden-tests-hidden)).
- Passwords are hashed with Argon2; sessions are signed JWTs; responses
  carry anti-framing and other security headers.

## How it fits together

```
 browser ──HTTPS──► Caddy ──► Next.js app (pages + API) ──► MongoDB
                                    │
                                    └── private network ──► Judge0 (API + queue)
                                                              ▲
                                                     extra Judge0 workers
```

- **App:** Next.js 16 (App Router) with React 19 and TypeScript. Pages and
  the API (`src/app/api`) live in one app. Requests pass through
  [proxy.ts](proxy.ts) (the Next.js 16 name for middleware).
- **Database:** MongoDB through Mongoose ([src/models](src/models)).
- **Judging:** Judge0 1.13.1. Each Run or Submit is **one** Judge0 job
  that compiles once and runs every test case
  ([docs/judging.md](docs/judging.md)). Judge0 scales by adding worker
  machines, with no app change.
- **Hosting:** Docker Compose for the app and MongoDB, Caddy for HTTPS.
- **Monitoring (optional):** Prometheus, Loki, Grafana, Alloy, cAdvisor and
  a MongoDB exporter ([docker-compose.monitoring.yml](docker-compose.monitoring.yml)).

## Running it locally

You need **Node.js 24** (the version the Docker image uses), **MongoDB**,
and a **Judge0** server you can reach (for Run and Submit).

> This project uses Next.js 16, which changed several APIs. Before
> changing framework code, read the guides in `node_modules/next/dist/docs/`
> (see [AGENTS.md](AGENTS.md)).

```bash
npm ci
cp .env.example .env.local   # then edit it, see below
npm run dev                  # http://localhost:3000
```

`.env.local` also needs two values that aren't in `.env.example`:

```
MONGODB_URI=mongodb://localhost:27017/code-o-fiesta
JWT_SECRET=<a long random string>
```

Then create the rounds and your admin account:

```bash
npm run rounds:create
npm run admin:create -- you@example.com "Your Name"   # asks for a password
```

Sign in at <http://localhost:3000/admin/login>.

## Configuration

Set these in `.env.local` for development, or `/opt/codeofiesta/.env` on a
server. [.env.example](.env.example) explains each one.

| Variable | Needed for | Notes |
|---|---|---|
| `MONGODB_URI` | everything | Set by Docker Compose on a server |
| `JWT_SECRET` | sign-in | Long and random; changing it signs everyone out |
| `JUDGE0_API_URL`, `JUDGE0_AUTH_TOKEN` | Run, Submit | Judge0's private address and token |
| `JUDGE0_MAX_CPU_TIME_LIMIT`, `JUDGE0_MAX_WALL_TIME_LIMIT`, `JUDGE0_MAX_MEMORY_LIMIT` | Submit | Must match `judge0.conf`; we use 60 / 90 / 512000 |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | emailing credentials | Optional; without them, registration works but sends no email |
| `APP_URL` | links in emails | Public URL, no trailing slash |
| `AI_KEY_ENCRYPTION_SECRET` | hint assistant | 32 random bytes, base64; changing it makes saved keys unreadable |
| `GEMINI_ADMIN_TEST_KEY` | admin "Test model" check | Never used for participants |
| `MONGODB_MAX_POOL_SIZE` | tuning | Default 10 locally, 50 in Docker |
| `METRICS_TOKEN`, `GRAFANA_ADMIN_PASSWORD`, `LOKI_URL` | monitoring | Optional |

## Commands and scripts

**npm scripts** (local development):

| Command | Does |
|---|---|
| `npm run dev` / `build` / `start` | Develop, build, run the production build |
| `npm run lint` | ESLint |
| `npm run admin:create -- <email> "<name>"` | Create an admin, or reset one's password (typed in hidden) |
| `npm run rounds:create` | Create any missing round; safe to repeat |
| `npm run db:indexes` | Build the database indexes |
| `npm run questions:import` | Import questions |
| `npm run db:seed-test` / `db:reset` | Seed test data / reset the event |
| `npm run monitoring:up` / `monitoring:down` | Local monitoring stack |

**On a server**, run scripts inside the app container from
`/opt/codeofiesta`:

```bash
sudo docker compose exec app node --import tsx scripts/<script>.ts [arguments]
```

| Script | Does |
|---|---|
| `make-admins.ts "a@x.com\|Name" ...` | Create several admins at once and print generated passwords |
| `create-admin.ts <email> "<name>"` | Create one admin with a typed password |
| `create-rounds.ts`, `create-indexes.ts` | Rounds and indexes (`app-setup.sh` runs both) |
| `judge-selftest.ts` | Check every verdict in every language against Judge0 |
| `loadtest-problems.ts`, `loadtest-users.ts` | Load-test data, and its cleanup ([loadtest/README.md](loadtest/README.md)) |

## Deploying

Production runs on Ubuntu 24.04 VMs: one app VM (app, MongoDB, Caddy), one
Judge0 main VM, and Judge0 worker VMs as the participant count needs. The
scripts in [scripts/deploy/](scripts/deploy/) set them up:

| Script | Where | Does |
|---|---|---|
| `aws-launch.sh` | AWS CloudShell | Creates the whole setup; every VM sets itself up |
| `aws-add-workers.sh` | AWS CloudShell | Adds Judge0 workers to a running Judge0 server |
| `aws-teardown.sh` | AWS CloudShell | Deletes what the two scripts above created |
| `judge0-setup.sh` | Judge0 VM | Installs Judge0 1.13.1 (with the cgroup v1 switch it needs) |
| `judge0-worker-setup.sh` | worker VM | Runs extra Judge0 workers on the main server's queue |
| `app-setup.sh` | app VM | Builds and starts the app and sets up HTTPS for your domain |

The fastest route, from AWS CloudShell:

```bash
git clone --branch feature/monitoring-registration-assistant https://github.com/Yashwantgokul/Code-O-Fiestamod.git
KEY_NAME=<key pair> DOMAIN=<your domain> WORKERS=3 bash Code-O-Fiestamod/scripts/deploy/aws-launch.sh
```

**How many Judge0 workers?** About 100 participants need the main Judge0
server plus 3 workers (8 vCPUs). With one 2-vCPU Judge0 server, 38% of Runs
were left "pending" at that load. Step-by-step setup, sizing, costs and the
contest-day checklist are in the
[deployment report](docs/aws-deployment-and-load-test.md).

**Before every contest**, remove load-test data and restart Round 1
([checklist](docs/aws-deployment-and-load-test.md#7-contest-day-and-after)).

## Testing

- **Judge self-test** checks the judging pipeline end to end and should end
  with `43/43 checks passed`:
  `docker compose exec app node --import tsx scripts/judge-selftest.ts`
- **Load test** with [k6](https://k6.io): 100 simulated participants
  playing Round 1, with pass/fail thresholds. See
  [loadtest/README.md](loadtest/README.md).

Latest result, 100 participants, Judge0 main + 3 workers:

| | Result | Target |
|---|---|---|
| Failed requests | 0 of 9,962 | under 1% |
| Runs left "pending" | 0 of 1,994 | under 1% |
| Run response, p95 | 2.51 s | under 10 s |
| Submit to verdict, average | 1.73 s | |

## Project layout

```
src/
  app/              pages (round-1..3, admin, leaderboard, ...) and API routes (app/api)
  components/       UI: editor, round screens, verdict panels
  config/           round settings and event details
  lib/              database connection, Judge0 client, shared helpers
  models/           Mongoose models (User, Team, Problem, Submission, ...)
  services/         client-side services
proxy.ts            request proxy (Next.js 16 middleware)
scripts/            admin, data and test scripts; deploy/ for servers
loadtest/           k6 load test and its practice problems
monitoring/         Prometheus, Loki, Alloy and Grafana configuration
docs/               judging and deployment documentation
```

## Docs

- [How code is judged](docs/judging.md): compile-once judging with Judge0,
  stopping at the first failing test, verdicts, the Judge0 limits to
  configure, and how to check it.
- [Load testing](loadtest/README.md): practice problems with 15 test cases
  each, 100 simulated participants with k6, and the cleanup to run before
  the contest.
- [AWS deployment and load test](docs/aws-deployment-and-load-test.md): the
  servers, the problems fixed while setting them up, the before-and-after
  load test that sized Judge0, and the runbook for rebuilding and for
  contest day.
