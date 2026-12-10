# Load testing

Tools for rehearsing the contest with 100 simulated participants before the
real event. You watch the result live in Grafana. Everything here is test data
with its own cleanup script. **Run every cleanup before the contest.**

| What | Add | Remove |
|---|---|---|
| 18 practice problems, 15 test cases each | `scripts/loadtest-problems.ts create` | `scripts/loadtest-problems-cleanup.ts` |
| 50 test teams (100 users) | `scripts/loadtest-users.ts create 50` | `scripts/loadtest-users.ts cleanup` |

Other files:

- `k6-participants.js`: the k6 test itself.
- `problems.js`: the practice problems and their solutions.
- `../monitoring/grafana/dashboards/k6-load-test.json`: the Grafana dashboard.

All commands below run on the app server, from the repository folder.

## The practice problems

Eighteen problems, each with 15 test cases: 2 visible (also shown as examples)
and 13 hidden, from tiny edge cases up to the largest allowed input.

- **Round 1:** 12 problems, 3 per path (Triangle: math, Circle: strings,
  Square: arrays, Star: loops/patterns). Every path gets a full set of 3.
- **Round 2:** 3 problems.
- **Round 3:** 3 problems.

Titles start with `[Load test]`, which is how cleanup finds them. The test
cases come from a fixed seed, so `create` always produces the same tests, and
running it again refreshes the problems instead of duplicating them. Each
problem has a correct solution in Python, C++ and Java in `problems.js`.

```bash
# Add them (they are active immediately, in all three rounds)
docker compose exec app node --import tsx scripts/loadtest-problems.ts create

# Check them: judges every solution against all 15 tests, plus wrong code
# that must fail. Should end with "72/72 checks passed".
docker compose exec app node --import tsx scripts/loadtest-problems.ts verify

# Remove them, and every submission made to them
docker compose exec app node --import tsx scripts/loadtest-problems-cleanup.ts
```

While the problems exist, **anyone playing a round can get them**. Rounds 2
and 3 show every active problem, and Round 1 picks from all problems of the
chosen topic. So add them only for testing, and clean up before the contest.
If a real team was given one, cleanup lists that team so you can restart its
round from the admin panel.

You can also try the problems yourself: log in as a test user, or as your own
participant account, and play any round while they're active.

## Running the load test

**1. Once per server:** save a password for the test users and the k6 runner
script.

```bash
openssl rand -base64 18 > ~/.lt_pw && chmod 600 ~/.lt_pw
cat > ~/k6run.sh <<'EOF'
#!/bin/bash
cd ~/Code-O-Fiestamod || exit 1
NET=$(docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}}{{end}}' $(docker compose -f docker-compose.monitoring.yml ps -q prometheus))
[ -z "$NET" ] && { echo "Prometheus container not found - is monitoring running?"; exit 1; }
docker run --rm -i --network "$NET" --add-host codeofiesta.duckdns.org:host-gateway \
  -v "$PWD/loadtest:/scripts:ro" -e LOADTEST_PASSWORD="$(cat ~/.lt_pw)" \
  -e K6_PROMETHEUS_RW_SERVER_URL=http://prometheus:9090/api/v1/write \
  -e 'K6_PROMETHEUS_RW_TREND_STATS=p(95),p(99),avg,max' \
  "$@" grafana/k6 run -o experimental-prometheus-rw /scripts/k6-participants.js
EOF
chmod +x ~/k6run.sh
```

**2. Add the test data**, then start Round 1 in the admin panel.

```bash
docker compose exec app node --import tsx scripts/loadtest-problems.ts create
docker compose exec -e LOADTEST_PASSWORD="$(cat ~/.lt_pw)" app node --import tsx scripts/loadtest-users.ts create 50
```

**3. Run k6.**

```bash
~/k6run.sh -e USERS=4 -e PROFILE=burst                  # quick check, about a minute
~/k6run.sh -e USERS=100 -e PROFILE=steady -e HOLD=8m    # the real test, about 11 minutes
~/k6run.sh -e USERS=100 -e PROFILE=burst                # everyone at once, like a round start
```

| Setting | Meaning | Default |
|---|---|---|
| `USERS` | simulated participants, at most 2 × the teams created | 100 |
| `PROFILE` | `steady`: ramp up over 2 min, hold, ramp down. `burst`: everyone runs and submits 3 times at once. | steady |
| `HOLD` | how long `steady` holds full load | 8m |
| `CORRECT` | share of Runs and Submits that send a correct solution; the rest send wrong code | 0.7 |

Each simulated participant logs in, and the team's first member picks a Round
1 path. Then each participant repeats: the IDE's background requests, a
pause to "think", Run on the examples, and about one time in three a Submit,
waiting for the verdict. The language mix is 50% Python, 35% C++ and 15% Java.

Watch it in Grafana under **Dashboards → Code-O-Fiesta Load Test (k6)**.

**4. Read the result.** At the end, k6 prints ✓ or ✗ for each goal:

- `http_req_failed`: under 1% of requests fail;
- `run_pending`: under 1% of Runs show "pending" (Judge0 too slow);
- `http_req_duration{name:run}`: 95% of Runs answer within 10 s;
- `checks`: over 99% of logins, Runs and Submits work.

`submit_to_verdict` shows how long Submit takes to reach a verdict.

**5. Clean up.**

```bash
docker compose exec app node --import tsx scripts/loadtest-users.ts cleanup
docker compose exec app node --import tsx scripts/loadtest-problems-cleanup.ts
```

Then click Restart ↺ on Round 1 if you want it reset.

## Good to know

- k6 runs on the app server, so it shares that server's CPU. It's light, but
  keep it in mind when reading the server's CPU graph.
- Test teams appear on the leaderboard while they exist.
- The load test plays Round 1 only. Rounds 2 and 3 have relay and constraint
  rules a script can't play realistically; try their practice problems by hand.
- How judging works, and the Judge0 limits that 15-test problems need:
  [docs/judging.md](../docs/judging.md).
