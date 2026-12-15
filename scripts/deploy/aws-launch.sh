#!/usr/bin/env bash
# Creates the whole Code-O-Fiesta stack on AWS, from AWS CloudShell:
#   - a Judge0 main VM, WORKERS extra Judge0 worker VMs, and the app VM
#   - three security groups, and an Elastic IP for the app
# Every VM then sets itself up (judge0-setup.sh --with-workers,
# judge0-worker-setup.sh, app-setup.sh), including the Judge0 reboot.
# Nothing needs SSH; the whole stack is ready about 15-20 minutes later.
#
#   KEY_NAME=yg DOMAIN=codeofiesta.duckdns.org bash aws-launch.sh
#
# Settings (environment):
#   KEY_NAME       EC2 key pair for SSH (required, must exist in the region)
#   DOMAIN         the site's domain (required); point it at the printed IP
#   DUCKDNS_TOKEN  optional: updates DOMAIN on DuckDNS to the new IP for you
#   WORKERS        extra Judge0 worker VMs (default 3)
#   NAME           prefix for names and tags (default codeofiesta)
#   REGION         default: CloudShell's region (the one picked in the console)
#   APP_TYPE / JUDGE0_TYPE / DISK_GB   default m7i-flex.large / c7i-flex.large / 30
#   REPO_URL / BRANCH                  where the VMs get the code
#
# Remove everything again with aws-teardown.sh (same NAME and REGION).
set -euo pipefail

KEY_NAME=${KEY_NAME:?set KEY_NAME, e.g. KEY_NAME=yg}
DOMAIN=${DOMAIN:?set DOMAIN, e.g. DOMAIN=codeofiesta.duckdns.org}
WORKERS=${WORKERS:-3}
NAME=${NAME:-codeofiesta}
REGION=${REGION:-${AWS_REGION:-$(aws configure get region || true)}}
REGION=${REGION:?set REGION, e.g. REGION=ap-south-1}
APP_TYPE=${APP_TYPE:-m7i-flex.large}
JUDGE0_TYPE=${JUDGE0_TYPE:-c7i-flex.large}
DISK_GB=${DISK_GB:-30}
REPO_URL=${REPO_URL:-https://github.com/Yashwantgokul/Code-O-Fiestamod.git}
BRANCH=${BRANCH:-feature/monitoring-registration-assistant}
DOMAIN=${DOMAIN#https://}; DOMAIN=${DOMAIN#http://}; DOMAIN=${DOMAIN%/}

export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION
log() { printf '\n==> %s\n' "$*"; }
tags() { # resource type, Name
  echo "ResourceType=$1,Tags=[{Key=Name,Value=$2},{Key=Project,Value=$NAME}]"
}

if [ -n "$(aws ec2 describe-instances \
    --filters "Name=tag:Project,Values=$NAME" "Name=instance-state-name,Values=pending,running,stopping,stopped" \
    --query 'Reservations[].Instances[].InstanceId' --output text)" ]; then
  echo "Instances tagged Project=$NAME already exist in $REGION. Run aws-teardown.sh first, or use another NAME." >&2
  exit 1
fi
aws ec2 describe-key-pairs --key-names "$KEY_NAME" >/dev/null \
  || { echo "Key pair $KEY_NAME not found in $REGION. Create it in EC2 > Key pairs first." >&2; exit 1; }

log "Finding the Ubuntu 24.04 image and the default VPC in $REGION"
AMI=$(aws ssm get-parameter \
  --name /aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id \
  --query Parameter.Value --output text)
VPC=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)
[ "$VPC" != "None" ] || { echo "No default VPC in $REGION." >&2; exit 1; }
echo "AMI $AMI, VPC $VPC"

# Security groups ------------------------------------------------------------
sg() { # name description -> id (creates it if missing)
  local id
  id=$(aws ec2 describe-security-groups --filters "Name=group-name,Values=$1" "Name=vpc-id,Values=$VPC" \
    --query 'SecurityGroups[0].GroupId' --output text)
  if [ "$id" = "None" ]; then
    id=$(aws ec2 create-security-group --group-name "$1" --description "$2" --vpc-id "$VPC" \
      --tag-specifications "$(tags security-group "$1")" --query GroupId --output text)
  fi
  echo "$id"
}
allow() { # group, port, cidr-or-group
  local src
  case "$3" in sg-*) src=(--source-group "$3") ;; *) src=(--cidr "$3") ;; esac
  aws ec2 authorize-security-group-ingress --group-id "$1" --protocol tcp --port "$2" "${src[@]}" \
    >/dev/null 2>&1 || true # already there
}

log "Creating security groups"
SG_APP=$(sg "$NAME-app" "Code-O-Fiesta app: SSH, HTTP, HTTPS")
SG_J0=$(sg "$NAME-judge0" "Code-O-Fiesta Judge0 main")
SG_WK=$(sg "$NAME-judge0-worker" "Code-O-Fiesta Judge0 workers")
for port in 22 80 443; do allow "$SG_APP" "$port" 0.0.0.0/0; done
allow "$SG_J0" 22 0.0.0.0/0
allow "$SG_J0" 2358 "$SG_APP"
allow "$SG_J0" 5432 "$SG_WK"
allow "$SG_J0" 6379 "$SG_WK"
allow "$SG_WK" 22 0.0.0.0/0
echo "app $SG_APP, judge0 $SG_J0, workers $SG_WK"

# Secrets shared between the VMs -----------------------------------------------
JUDGE0_AUTH_TOKEN=$(openssl rand -hex 32)
REDIS_PASSWORD=$(openssl rand -hex 24)
POSTGRES_PASSWORD=$(openssl rand -hex 24)

# User data: a boot script that runs one setup script, again at each boot until
# it has succeeded once (the Judge0 scripts reboot halfway), logging to
# /var/log/codeofiesta-setup.log.
user_data() { # env lines
  cat <<EOF
#!/bin/bash
umask 077
cat > /etc/codeofiesta-setup.env <<'ENVEOF'
REPO_URL=$REPO_URL
BRANCH=$BRANCH
$1
ENVEOF
EOF
  cat <<'EOF'
mkdir -p /var/lib/cloud/scripts/per-boot
cat > /var/lib/cloud/scripts/per-boot/codeofiesta-setup.sh <<'BOOT'
#!/bin/bash
[ -f /var/lib/codeofiesta-setup.done ] && exit 0
exec >> /var/log/codeofiesta-setup.log 2>&1
set -a; . /etc/codeofiesta-setup.env; set +a
export HOME=/root
for attempt in $(seq 1 60); do
  echo "=== $(date -u) attempt $attempt: $SETUP_SCRIPT $SETUP_ARGS"
  if [ ! -d /root/Code-O-Fiestamod/.git ]; then
    rm -rf /root/Code-O-Fiestamod
    git clone --branch "$BRANCH" "$REPO_URL" /root/Code-O-Fiestamod || { sleep 30; continue; }
  fi
  if bash "/root/Code-O-Fiestamod/scripts/deploy/$SETUP_SCRIPT" $SETUP_ARGS < /dev/null; then
    touch /var/lib/codeofiesta-setup.done
    echo "=== $(date -u) SETUP FINISHED"
    exit 0
  fi
  sleep 30
done
echo "=== $(date -u) gave up after 60 attempts"
BOOT
chmod 700 /var/lib/cloud/scripts/per-boot/codeofiesta-setup.sh
setsid /var/lib/cloud/scripts/per-boot/codeofiesta-setup.sh >/dev/null 2>&1 < /dev/null &
EOF
}

launch() { # name, type, security group, count, user-data -> "id private-ip" lines
  local ud
  ud=$(mktemp)
  printf '%s\n' "$5" > "$ud"
  aws ec2 run-instances --image-id "$AMI" --instance-type "$2" --key-name "$KEY_NAME" \
    --security-group-ids "$3" --count "$4" \
    --block-device-mappings "[{\"DeviceName\":\"/dev/sda1\",\"Ebs\":{\"VolumeSize\":$DISK_GB,\"VolumeType\":\"gp3\",\"DeleteOnTermination\":true}}]" \
    --tag-specifications "$(tags instance "$1")" "$(tags volume "$1")" \
    --user-data "file://$ud" \
    --query 'Instances[].[InstanceId,PrivateIpAddress]' --output text
  rm -f "$ud"
}

log "Launching the Judge0 main VM ($JUDGE0_TYPE)"
SETUP_ARGS=""; [ "$WORKERS" -gt 0 ] && SETUP_ARGS="--with-workers"
read -r J0_ID J0_IP < <(launch "$NAME-judge0" "$JUDGE0_TYPE" "$SG_J0" 1 "$(user_data "SETUP_SCRIPT=judge0-setup.sh
SETUP_ARGS=$SETUP_ARGS
JUDGE0_AUTH_TOKEN=$JUDGE0_AUTH_TOKEN
REDIS_PASSWORD=$REDIS_PASSWORD
POSTGRES_PASSWORD=$POSTGRES_PASSWORD")")
[ -n "${J0_IP:-}" ] || { echo "Launching the Judge0 main VM failed." >&2; exit 1; }
echo "$J0_ID at $J0_IP"

WORKER_IDS=""
if [ "$WORKERS" -gt 0 ]; then
  log "Launching $WORKERS Judge0 worker VM(s) ($JUDGE0_TYPE)"
  WORKER_IDS=$(launch "$NAME-judge0-worker" "$JUDGE0_TYPE" "$SG_WK" "$WORKERS" "$(user_data "SETUP_SCRIPT=judge0-worker-setup.sh
SETUP_ARGS=
MAIN_IP=$J0_IP
REDIS_PASSWORD=$REDIS_PASSWORD
POSTGRES_PASSWORD=$POSTGRES_PASSWORD")" | awk '{print $1}' | xargs)
  echo "$WORKER_IDS"
fi

log "Launching the app VM ($APP_TYPE)"
read -r APP_ID _ < <(launch "$NAME-app" "$APP_TYPE" "$SG_APP" 1 "$(user_data "SETUP_SCRIPT=app-setup.sh
SETUP_ARGS=
DOMAIN=$DOMAIN
JUDGE0_API_URL=http://$J0_IP:2358
JUDGE0_AUTH_TOKEN=$JUDGE0_AUTH_TOKEN")")
[ -n "${APP_ID:-}" ] || { echo "Launching the app VM failed." >&2; exit 1; }
echo "$APP_ID"

log "Giving the app a fixed public IP (Elastic IP)"
read -r EIP_ALLOC APP_IP < <(aws ec2 allocate-address --domain vpc \
  --tag-specifications "$(tags elastic-ip "$NAME-app")" --query '[AllocationId,PublicIp]' --output text)
aws ec2 wait instance-running --instance-ids "$APP_ID"
aws ec2 associate-address --allocation-id "$EIP_ALLOC" --instance-id "$APP_ID" >/dev/null
echo "$APP_IP"

if [ -n "${DUCKDNS_TOKEN:-}" ] && [[ "$DOMAIN" == *.duckdns.org ]]; then
  log "Pointing $DOMAIN at $APP_IP on DuckDNS"
  sub=${DOMAIN%.duckdns.org}
  curl -fsS "https://www.duckdns.org/update?domains=${sub##*.}&token=$DUCKDNS_TOKEN&ip=$APP_IP"; echo
fi

J0_PUBLIC=$(aws ec2 describe-instances --instance-ids "$J0_ID" \
  --query 'Reservations[0].Instances[0].PublicIpAddress' --output text)

SUMMARY="$HOME/$NAME-$REGION.txt"
umask 077
cat > "$SUMMARY" <<EOF
Code-O-Fiesta stack "$NAME" in $REGION, launched $(date -u)

Site:            https://$DOMAIN   (A record -> $APP_IP)
App VM:          $APP_ID  ssh ubuntu@$APP_IP
Judge0 main:     $J0_ID  ssh ubuntu@$J0_PUBLIC  (private $J0_IP)
Judge0 workers:  ${WORKER_IDS:-none}

JUDGE0_API_URL=http://$J0_IP:2358
JUDGE0_AUTH_TOKEN=$JUDGE0_AUTH_TOKEN
REDIS_PASSWORD=$REDIS_PASSWORD
POSTGRES_PASSWORD=$POSTGRES_PASSWORD

Each VM sets itself up; follow it with:
  sudo tail -f /var/log/codeofiesta-setup.log
It is done when the log ends with "SETUP FINISHED" (about 15-20 minutes).
EOF

cat "$SUMMARY"
cat <<EOF

========================================================================
Saved to $SUMMARY (keep it private).
EOF
[ -n "${DUCKDNS_TOKEN:-}" ] || echo "Now point $DOMAIN at $APP_IP (DuckDNS: set the IP and click update ip)."
cat <<EOF
When the app VM's log says SETUP FINISHED, create admins:
  ssh ubuntu@$APP_IP, then
  cd /opt/codeofiesta && sudo docker compose exec app node --import tsx scripts/make-admins.ts "you@x.com|Your Name"
Remove everything:  NAME=$NAME REGION=$REGION bash aws-teardown.sh
========================================================================
EOF
