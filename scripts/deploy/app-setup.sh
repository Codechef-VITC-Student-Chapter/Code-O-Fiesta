#!/usr/bin/env bash
# Sets up the Code-O-Fiesta app (Next.js + MongoDB in Docker, Caddy for HTTPS)
# on a fresh Ubuntu 22.04 or 24.04 VM. Run judge0-setup.sh on the Judge0 VM first.
#
#   sudo bash app-setup.sh
#
# It asks for anything not set in the environment:
#   DOMAIN          the site's domain, e.g. codeofiesta.example.com
#   JUDGE0_API_URL  printed by judge0-setup.sh, e.g. http://10.160.0.2:2358
#   JUDGE0_AUTH_TOKEN  printed by judge0-setup.sh
#   REPO_URL        defaults to the GitHub repo below
#   BRANCH          defaults to the branch below
#
# If /opt/codeofiesta already holds the code (uploaded instead of cloned), it
# uses that. If /opt/codeofiesta/.env already exists (for example copied from
# the old server), it keeps it and only updates the Judge0 lines.
# Safe to run again to pull new code and rebuild.
set -euo pipefail

APP_DIR=/opt/codeofiesta
REPO_URL=${REPO_URL:-https://github.com/Yashwantgokul/Code-O-Fiestamod.git}
BRANCH=${BRANCH:-feature/monitoring-registration-assistant}

# Must match MAX_CPU_TIME_LIMIT / MAX_WALL_TIME_LIMIT in judge0-setup.sh.
JUDGE0_MAX_CPU_TIME_LIMIT=60
JUDGE0_MAX_WALL_TIME_LIMIT=90

if [ "$(id -u)" -ne 0 ]; then
  echo "Run with sudo: sudo bash $0" >&2
  exit 1
fi

log() { printf '\n==> %s\n' "$*"; }
ask() { # var prompt
  if [ -z "${!1:-}" ]; then
    read -r -p "$2: " "$1"
  fi
  if [ -z "${!1:-}" ]; then
    echo "$1 is required." >&2
    exit 1
  fi
}

ENV_FILE="$APP_DIR/.env"
set_env() { # key value: replace the line or append it
  if grep -q "^$1=" "$ENV_FILE"; then
    sed -i "s|^$1=.*|$1=$2|" "$ENV_FILE"
  else
    echo "$1=$2" >> "$ENV_FILE"
  fi
}

ask DOMAIN "Domain of the site (e.g. codeofiesta.example.com)"
ask JUDGE0_API_URL "JUDGE0_API_URL from judge0-setup.sh (e.g. http://10.160.0.2:2358)"
ask JUDGE0_AUTH_TOKEN "JUDGE0_AUTH_TOKEN from judge0-setup.sh"
DOMAIN=${DOMAIN#https://}; DOMAIN=${DOMAIN#http://}; DOMAIN=${DOMAIN%/}
JUDGE0_API_URL=${JUDGE0_API_URL%/}

# 1. Packages, swap, Docker, Caddy -------------------------------------------
log "Installing packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl git openssl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https

if ! swapon --show | grep -q .; then
  log "Adding 2 GB swap (the Next.js build needs the room)"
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

if ! command -v caddy >/dev/null; then
  log "Installing Caddy"
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
    | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
    > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

# 2. Code --------------------------------------------------------------------
if [ -d "$APP_DIR/.git" ]; then
  log "Updating code ($BRANCH)"
  git -C "$APP_DIR" fetch origin "$BRANCH"
  git -C "$APP_DIR" checkout "$BRANCH"
  git -C "$APP_DIR" pull --ff-only origin "$BRANCH"
elif [ -f "$APP_DIR/docker-compose.yml" ]; then
  log "Using the code already in $APP_DIR"
else
  log "Cloning $REPO_URL ($BRANCH)"
  echo "If the repo is private, use your GitHub username and a personal access token as the password."
  git clone --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi

# 3. .env --------------------------------------------------------------------
if [ ! -f "$ENV_FILE" ]; then
  log "Creating $ENV_FILE with new secrets"
  cat > "$ENV_FILE" <<EOF
JWT_SECRET=$(openssl rand -hex 32)
JUDGE0_API_URL=$JUDGE0_API_URL
JUDGE0_AUTH_TOKEN=$JUDGE0_AUTH_TOKEN
JUDGE0_MAX_CPU_TIME_LIMIT=$JUDGE0_MAX_CPU_TIME_LIMIT
JUDGE0_MAX_WALL_TIME_LIMIT=$JUDGE0_MAX_WALL_TIME_LIMIT
JUDGE0_MAX_MEMORY_LIMIT=512000
MONGODB_MAX_POOL_SIZE=50
APP_URL=https://$DOMAIN

# Outgoing email (participant credentials). Fill in, then: docker compose up -d
SMTP_HOST=
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASS=
MAIL_FROM=

# Hint assistant. Changing this makes saved participant keys unreadable.
AI_KEY_ENCRYPTION_SECRET=$(openssl rand -base64 32)
GEMINI_ADMIN_TEST_KEY=

METRICS_TOKEN=$(openssl rand -hex 32)
LOKI_URL=
EOF
  NEW_ENV=1
else
  log "Keeping existing $ENV_FILE, updating the Judge0 lines"
  set_env JUDGE0_API_URL "$JUDGE0_API_URL"
  set_env JUDGE0_AUTH_TOKEN "$JUDGE0_AUTH_TOKEN"
  set_env JUDGE0_MAX_CPU_TIME_LIMIT "$JUDGE0_MAX_CPU_TIME_LIMIT"
  set_env JUDGE0_MAX_WALL_TIME_LIMIT "$JUDGE0_MAX_WALL_TIME_LIMIT"
fi
chmod 600 "$ENV_FILE"

# 4. Check Judge0 is reachable -----------------------------------------------
log "Checking this VM can reach Judge0 at $JUDGE0_API_URL"
if curl -fsS --max-time 10 -H "X-Auth-Token: $JUDGE0_AUTH_TOKEN" "$JUDGE0_API_URL/about" >/dev/null; then
  echo "Judge0 is reachable."
else
  echo "WARNING: cannot reach Judge0. Check the Judge0 VM is running, the IP and token are right," >&2
  echo "and the firewall allows port 2358 inside the VPC. Continuing; fix it before the contest." >&2
fi

# 5. App ---------------------------------------------------------------------
log "Building and starting the app (the first build takes a few minutes)"
cd "$APP_DIR"
docker compose up -d --build

log "Waiting for the app to become healthy"
for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 5
done
if [ -z "${READY:-}" ]; then
  echo "The app did not become healthy within 5 minutes. Check: cd $APP_DIR && docker compose logs app" >&2
  exit 1
fi

log "Creating database indexes and rounds (safe to repeat)"
docker compose exec -T app node --import tsx scripts/create-indexes.ts
docker compose exec -T app node --import tsx scripts/create-rounds.ts

# 6. Caddy (HTTPS) -----------------------------------------------------------
log "Configuring Caddy for $DOMAIN"
# Extra sites (for example Grafana) go in /etc/caddy/sites/*.caddy, so this
# rewrite of the Caddyfile keeps them.
mkdir -p /etc/caddy/sites
{
  cat <<EOF
$DOMAIN {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3000
}
EOF
  if compgen -G '/etc/caddy/sites/*.caddy' >/dev/null; then
    echo
    echo 'import /etc/caddy/sites/*.caddy'
  fi
} > /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl enable caddy
systemctl reload caddy || systemctl restart caddy

public_ip() { # GCP, then AWS (IMDSv2) metadata
  curl -fsS --max-time 3 -H 'Metadata-Flavor: Google' \
    http://metadata.google.internal/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip 2>/dev/null && return
  local t
  t=$(curl -fsS --max-time 3 -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' \
    http://169.254.169.254/latest/api/token 2>/dev/null) \
    && curl -fsS --max-time 3 -H "X-aws-ec2-metadata-token: $t" \
      http://169.254.169.254/latest/meta-data/public-ipv4 2>/dev/null && return
  echo '<this VM public IP>'
}
EXTERNAL_IP=$(public_ip)

cat <<EOF

========================================================================
The app is running.

1. Point $DOMAIN (DNS A record) at $EXTERNAL_IP.
   Caddy gets the HTTPS certificate on its own once DNS reaches this VM;
   watch it with: journalctl -u caddy -f

2. Create an admin account:
   cd $APP_DIR && sudo docker compose exec app node --import tsx scripts/create-admin.ts you@example.com "Your Name"

3. Check judging end to end (should end with 43/43 checks passed):
   cd $APP_DIR && sudo docker compose exec app node --import tsx scripts/judge-selftest.ts
EOF
if [ -n "${NEW_ENV:-}" ]; then
  cat <<EOF

4. Fill in SMTP_* and GEMINI_ADMIN_TEST_KEY in $ENV_FILE, then:
   cd $APP_DIR && sudo docker compose up -d
EOF
fi
echo "========================================================================"
