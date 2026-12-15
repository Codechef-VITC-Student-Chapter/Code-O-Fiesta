#!/usr/bin/env bash
# Sets up Judge0 1.13.1 on a fresh Ubuntu 22.04 or 24.04 VM (not 26.04: it has no cgroup v1).
#
#   sudo bash judge0-setup.sh                  # Judge0 on this VM only
#   sudo bash judge0-setup.sh --with-workers   # also let worker VMs join
#
# Judge0 1.13.1 needs cgroup v1. The first run switches the VM to cgroup v1
# and reboots; SSH in again and run the same command a second time to finish.
# Safe to run again later: it keeps the passwords and token it generated.
#
# --with-workers publishes Postgres (5432) and Redis (6379) on this VM's
# private IP so judge0-worker-setup.sh on other VMs can share the queue.
# Allow those ports only from the worker VMs (AWS security group / GCP
# firewall rule), never from the internet.
#
# At the end it prints the JUDGE0_API_URL and JUDGE0_AUTH_TOKEN to give
# app-setup.sh, and with --with-workers the values for the worker script.
set -euo pipefail

WITH_WORKERS=0
for arg in "$@"; do
  case "$arg" in
    --with-workers) WITH_WORKERS=1 ;;
    *) echo "Unknown option: $arg" >&2; exit 1 ;;
  esac
done

JUDGE0_VERSION=1.13.1
INSTALL_DIR=/opt/judge0
CONF="$INSTALL_DIR/judge0.conf"

# Must match JUDGE0_MAX_* in the app's .env (see docs/judging.md).
MAX_CPU_TIME_LIMIT=60
MAX_WALL_TIME_LIMIT=90

if [ "$(id -u)" -ne 0 ]; then
  echo "Run with sudo: sudo bash $0" >&2
  exit 1
fi

log() { printf '\n==> %s\n' "$*"; }

set_conf() { # key value: replace the line or append it
  if grep -q "^$1=" "$CONF"; then
    sed -i "s|^$1=.*|$1=$2|" "$CONF"
  else
    echo "$1=$2" >> "$CONF"
  fi
}
get_conf() { grep -m1 "^$1=" "$CONF" | cut -d= -f2- || true; }

# 1. cgroup v1 ---------------------------------------------------------------
GRUB_DROPIN=/etc/default/grub.d/99-judge0-cgroup-v1.cfg
if [ "$(stat -fc %T /sys/fs/cgroup)" = "cgroup2fs" ]; then
  if [ -f "$GRUB_DROPIN" ]; then
    echo "Still on cgroup v2 after the reboot. Use an Ubuntu 22.04 or 24.04 image (26.04 cannot run Judge0 1.13.1)." >&2
    exit 1
  fi
  log "Switching to cgroup v1 (Judge0 needs it), then rebooting"
  mkdir -p /etc/default/grub.d
  echo 'GRUB_CMDLINE_LINUX="$GRUB_CMDLINE_LINUX systemd.unified_cgroup_hierarchy=0"' > "$GRUB_DROPIN"
  update-grub
  echo
  echo "Rebooting now. SSH in again in about a minute and run: sudo bash $0 $*"
  reboot
  # Not finished yet: aws-launch.sh reruns the script after the reboot until
  # it exits 0.
  exit 3
fi

# 2. Packages, swap, Docker --------------------------------------------------
log "Installing packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl unzip openssl ca-certificates

if ! swapon --show | grep -q .; then
  log "Adding 2 GB swap"
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

if ! command -v docker >/dev/null; then
  log "Installing Docker"
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

# 3. Judge0 ------------------------------------------------------------------
if [ ! -f "$CONF" ]; then
  log "Downloading Judge0 $JUDGE0_VERSION"
  tmp=$(mktemp -d)
  curl -fsSL -o "$tmp/judge0.zip" \
    "https://github.com/judge0/judge0/releases/download/v$JUDGE0_VERSION/judge0-v$JUDGE0_VERSION.zip"
  unzip -q "$tmp/judge0.zip" -d "$tmp"
  mkdir -p "$INSTALL_DIR"
  cp -r "$tmp/judge0-v$JUDGE0_VERSION/." "$INSTALL_DIR/"
  rm -rf "$tmp"
fi

log "Configuring judge0.conf"
# Only set once: changing the Postgres password later breaks the database.
# Taken from the environment when given (aws-launch.sh does), else generated.
[ -n "$(get_conf REDIS_PASSWORD)" ]    || set_conf REDIS_PASSWORD "${REDIS_PASSWORD:-$(openssl rand -hex 24)}"
[ -n "$(get_conf POSTGRES_PASSWORD)" ] || set_conf POSTGRES_PASSWORD "${POSTGRES_PASSWORD:-$(openssl rand -hex 24)}"
[ -n "$(get_conf AUTHN_TOKEN)" ]       || set_conf AUTHN_TOKEN "${JUDGE0_AUTH_TOKEN:-$(openssl rand -hex 32)}"
set_conf AUTHN_HEADER X-Auth-Token
set_conf REDIS_PORT 6379
set_conf POSTGRES_PORT 5432
set_conf MAX_CPU_TIME_LIMIT "$MAX_CPU_TIME_LIMIT"
set_conf MAX_WALL_TIME_LIMIT "$MAX_WALL_TIME_LIMIT"
set_conf MAX_QUEUE_SIZE 500
set_conf ENABLE_ADDITIONAL_FILES true
# Per-process limits break Java (docs/judging.md).
set_conf ENABLE_PER_PROCESS_AND_THREAD_MEMORY_LIMIT false
# The server and workers read this file inside their containers as a
# non-root user, so it must be world-readable (only root and ubuntu log in).
chmod 644 "$CONF"

PRIVATE_IP=$(ip route get 1.1.1.1 | awk '{for (i = 1; i < NF; i++) if ($i == "src") print $(i + 1)}')

OVERRIDE="$INSTALL_DIR/docker-compose.override.yml"
if [ "$WITH_WORKERS" = 1 ]; then
  log "Publishing Postgres and Redis on $PRIVATE_IP for worker VMs"
  cat > "$OVERRIDE" <<EOF
# Written by judge0-setup.sh --with-workers: lets worker VMs reach the queue.
services:
  db:
    ports:
      - "$PRIVATE_IP:5432:5432"
  redis:
    ports:
      - "$PRIVATE_IP:6379:6379"
EOF
fi

log "Starting Judge0"
cd "$INSTALL_DIR"
docker compose up -d db redis
sleep 15
# Recreate so a rerun picks up any change to judge0.conf.
docker compose up -d --force-recreate server workers

TOKEN=$(get_conf AUTHN_TOKEN)
log "Waiting for Judge0 to answer"
for _ in $(seq 1 60); do
  if curl -fsS -H "X-Auth-Token: $TOKEN" http://localhost:2358/about >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 5
done
if [ -z "${READY:-}" ]; then
  echo "Judge0 did not answer within 5 minutes. Check: cd $INSTALL_DIR && sudo docker compose logs server" >&2
  exit 1
fi

log "Quick test: running a Python program"
RESULT=$(curl -fsS -X POST -H "X-Auth-Token: $TOKEN" -H 'Content-Type: application/json' \
  'http://localhost:2358/submissions?wait=true' \
  -d '{"language_id":71,"source_code":"print(\"ok\")"}' || true)
echo "$RESULT"
if ! echo "$RESULT" | grep -q '"stdout":"ok\\n"'; then
  echo
  echo "The test program did not print ok. Check: cd $INSTALL_DIR && sudo docker compose logs workers" >&2
  exit 1
fi

cat <<EOF

========================================================================
Judge0 is running. Put these in the app server's setup (app-setup.sh):

  JUDGE0_API_URL=http://$PRIVATE_IP:2358
  JUDGE0_AUTH_TOKEN=$TOKEN

The token is also in $CONF (AUTHN_TOKEN).
Containers restart on their own after a reboot.
EOF
if [ -f "$OVERRIDE" ]; then
  cat <<EOF

Worker VMs: give judge0-worker-setup.sh these three values:

  MAIN_IP=$PRIVATE_IP
  REDIS_PASSWORD=$(get_conf REDIS_PASSWORD)
  POSTGRES_PASSWORD=$(get_conf POSTGRES_PASSWORD)

Allow ports 5432 and 6379 into this VM from the worker VMs only.
EOF
fi
echo "========================================================================"
