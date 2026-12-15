#!/usr/bin/env bash
# Turns a fresh Ubuntu 22.04 or 24.04 VM into an extra Judge0 worker: it runs only
# Judge0's `workers` service and takes jobs from the main Judge0 VM's queue
# (its Redis and Postgres). The app keeps talking to the main VM only.
#
# First, on the main Judge0 VM:   sudo bash judge0-setup.sh --with-workers
# and allow ports 5432 and 6379 into it from this VM.
#
# Then here:
#   sudo bash judge0-worker-setup.sh
#
# It asks for MAIN_IP, REDIS_PASSWORD and POSTGRES_PASSWORD (printed by the
# main VM's script) unless they are set in the environment.
#
# Like the main VM, this needs cgroup v1: the first run switches to it and
# reboots; SSH in again and run the same command a second time to finish.
set -euo pipefail

JUDGE0_VERSION=1.13.1
INSTALL_DIR=/opt/judge0
CONF="$INSTALL_DIR/judge0.conf"

# Keep in step with judge0-setup.sh.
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
  echo "Rebooting now. SSH in again in about a minute and run: sudo bash $0"
  reboot
  # Not finished yet: aws-launch.sh reruns the script after the reboot until
  # it exits 0.
  exit 3
fi

# 2. Connection details --------------------------------------------------------
ask() { # var prompt [secret]
  if [ -z "${!1:-}" ]; then
    if [ "${3:-}" = secret ]; then
      read -r -s -p "$2: " "$1"; echo
    else
      read -r -p "$2: " "$1"
    fi
  fi
  if [ -z "${!1:-}" ]; then
    echo "$1 is required." >&2
    exit 1
  fi
}
ask MAIN_IP "Main Judge0 VM private IP (MAIN_IP)"
ask REDIS_PASSWORD "REDIS_PASSWORD from the main VM" secret
ask POSTGRES_PASSWORD "POSTGRES_PASSWORD from the main VM" secret

# 3. Packages, swap, Docker --------------------------------------------------
log "Installing packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl unzip ca-certificates redis-tools postgresql-client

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

# 4. Check the main VM's queue is reachable ------------------------------------
log "Checking Redis and Postgres on $MAIN_IP"
if ! REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli -h "$MAIN_IP" -p 6379 ping | grep -q PONG; then
  echo "Cannot reach Redis at $MAIN_IP:6379 with that password." >&2
  echo "Check: the main VM ran judge0-setup.sh --with-workers, the security group allows 6379 from this VM, and the password." >&2
  exit 1
fi
if ! PGPASSWORD="$POSTGRES_PASSWORD" PGCONNECT_TIMEOUT=10 \
    psql -h "$MAIN_IP" -p 5432 -U judge0 -d judge0 -tAc 'select 1' | grep -q 1; then
  echo "Cannot reach Postgres at $MAIN_IP:5432 with that password." >&2
  echo "Check: the security group allows 5432 from this VM, and the password." >&2
  exit 1
fi
echo "Both reachable."

# 5. Judge0 workers ----------------------------------------------------------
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

log "Configuring judge0.conf to use the main VM's queue"
set_conf REDIS_HOST "$MAIN_IP"
set_conf REDIS_PORT 6379
set_conf REDIS_PASSWORD "$REDIS_PASSWORD"
set_conf POSTGRES_HOST "$MAIN_IP"
set_conf POSTGRES_PORT 5432
set_conf POSTGRES_DB judge0
set_conf POSTGRES_USER judge0
set_conf POSTGRES_PASSWORD "$POSTGRES_PASSWORD"
set_conf MAX_CPU_TIME_LIMIT "$MAX_CPU_TIME_LIMIT"
set_conf MAX_WALL_TIME_LIMIT "$MAX_WALL_TIME_LIMIT"
set_conf ENABLE_ADDITIONAL_FILES true
set_conf ENABLE_PER_PROCESS_AND_THREAD_MEMORY_LIMIT false
# The server and workers read this file inside their containers as a
# non-root user, so it must be world-readable (only root and ubuntu log in).
chmod 644 "$CONF"

log "Starting workers only (no server, Postgres or Redis on this VM)"
cd "$INSTALL_DIR"
docker compose up -d --no-deps --force-recreate workers

sleep 20
if ! docker compose ps --status running --services | grep -qx workers; then
  echo "The workers container is not running. Check: cd $INSTALL_DIR && sudo docker compose logs workers" >&2
  exit 1
fi
docker compose logs --tail 20 workers

cat <<EOF

========================================================================
This VM is now a Judge0 worker for $MAIN_IP. It restarts on its own after
a reboot, as long as the main VM is up.

To prove it takes jobs, on the MAIN VM:
  cd /opt/judge0 && sudo docker compose stop workers
  then run a submission from the site (it should still get a verdict),
  then: sudo docker compose start workers

Watch this VM's workers:  cd $INSTALL_DIR && sudo docker compose logs -f workers
========================================================================
EOF
