#!/usr/bin/env bash
# Adds Judge0 worker VMs to a Judge0 main VM that already runs, from AWS
# CloudShell. Nothing else is touched: not the app VM, not Judge0 itself.
#
# First, on the Judge0 main VM (restarts Judge0 for about a minute):
#   sudo bash ~/Code-O-Fiestamod/scripts/deploy/judge0-setup.sh --with-workers
# and copy the MAIN_IP, REDIS_PASSWORD and POSTGRES_PASSWORD it prints.
#
# Then in CloudShell:
#   KEY_NAME=yg MAIN_IP=172.31.17.191 REDIS_PASSWORD=... POSTGRES_PASSWORD=... \
#     WORKERS=2 bash aws-add-workers.sh
#
# It finds the main VM by MAIN_IP, launches the workers in the same subnet,
# allows ports 5432 and 6379 into the main VM's security group from the
# workers' new security group only, and each worker sets itself up
# (judge0-worker-setup.sh, with its reboot). Ready in about 10 minutes.
#
# Remove the workers again with:  NAME=<same NAME> bash aws-teardown.sh
set -euo pipefail

KEY_NAME=${KEY_NAME:?set KEY_NAME, e.g. KEY_NAME=yg}
MAIN_IP=${MAIN_IP:?set MAIN_IP, the Judge0 main VM private IP}
REDIS_PASSWORD=${REDIS_PASSWORD:?set REDIS_PASSWORD, printed by judge0-setup.sh --with-workers}
POSTGRES_PASSWORD=${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD, printed by judge0-setup.sh --with-workers}
WORKERS=${WORKERS:-2}
NAME=${NAME:-codeofiesta-workers}
REGION=${REGION:-${AWS_REGION:-$(aws configure get region || true)}}
REGION=${REGION:?set REGION, e.g. REGION=ap-southeast-2}
JUDGE0_TYPE=${JUDGE0_TYPE:-c7i-flex.large}
DISK_GB=${DISK_GB:-30}
REPO_URL=${REPO_URL:-https://github.com/Yashwantgokul/Code-O-Fiestamod.git}
BRANCH=${BRANCH:-feature/monitoring-registration-assistant}

export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION
. "$(dirname "$0")/aws-common.sh"

check_key_pair

log "Finding the Judge0 main VM ($MAIN_IP) in $REGION"
read -r MAIN_ID SUBNET VPC MAIN_SG MAIN_NAME < <(aws ec2 describe-instances \
  --filters "Name=private-ip-address,Values=$MAIN_IP" "Name=instance-state-name,Values=running" \
  --query 'Reservations[0].Instances[0].[InstanceId,SubnetId,VpcId,SecurityGroups[0].GroupId,Tags[?Key==`Name`]|[0].Value]' \
  --output text)
if [ -z "${MAIN_ID:-}" ] || [ "$MAIN_ID" = "None" ]; then
  echo "No running instance with private IP $MAIN_IP in $REGION." >&2
  exit 1
fi
echo "$MAIN_ID ($MAIN_NAME), subnet $SUBNET, security group $MAIN_SG"

AMI=$(ubuntu_ami)

log "Creating the workers' security group and opening the queue to it"
SG_WK=$(sg "$NAME-judge0-worker" "Code-O-Fiesta Judge0 workers")
allow "$SG_WK" 22 0.0.0.0/0
allow "$MAIN_SG" 5432 "$SG_WK"
allow "$MAIN_SG" 6379 "$SG_WK"
echo "workers $SG_WK; $MAIN_SG now accepts 5432 and 6379 from it"

log "Launching $WORKERS worker VM(s) ($JUDGE0_TYPE)"
WORKER_IDS=$(launch "$NAME-judge0-worker" "$JUDGE0_TYPE" "$SG_WK" "$WORKERS" "$(user_data "SETUP_SCRIPT=judge0-worker-setup.sh
SETUP_ARGS=
MAIN_IP=$MAIN_IP
REDIS_PASSWORD=$REDIS_PASSWORD
POSTGRES_PASSWORD=$POSTGRES_PASSWORD")" | awk '{print $1}' | xargs)
[ -n "$WORKER_IDS" ] || { echo "Launching the workers failed." >&2; exit 1; }
aws ec2 wait instance-running --instance-ids $WORKER_IDS

aws ec2 describe-instances --instance-ids $WORKER_IDS \
  --query 'Reservations[].Instances[].[InstanceId,PublicIpAddress,PrivateIpAddress]' --output table

cat <<EOF

========================================================================
$WORKERS worker(s) launched for $MAIN_NAME ($MAIN_IP). Each sets itself up
in about 10 minutes, including one reboot. Follow one with:
  ssh -i yg.pem ubuntu@<public IP above>
  sudo tail -f /var/log/codeofiesta-setup.log
It is ready when the log ends with "SETUP FINISHED".

Remove these workers (only them):  NAME=$NAME REGION=$REGION bash aws-teardown.sh
========================================================================
EOF
