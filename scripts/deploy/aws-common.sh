# Shared by aws-launch.sh and aws-add-workers.sh (sourced, not run).
# Expects: NAME, KEY_NAME, DISK_GB, REPO_URL, BRANCH; VPC before sg();
# AMI before launch(); optional SUBNET to launch into one subnet.

log() { printf '\n==> %s\n' "$*"; }

tags() { # resource type, Name
  echo "ResourceType=$1,Tags=[{Key=Name,Value=$2},{Key=Project,Value=$NAME}]"
}

ubuntu_ami() {
  aws ssm get-parameter \
    --name /aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id \
    --query Parameter.Value --output text
}

check_key_pair() {
  aws ec2 describe-key-pairs --key-names "$KEY_NAME" >/dev/null \
    || { echo "Key pair $KEY_NAME not found in $AWS_REGION. Create it in EC2 > Key pairs first." >&2; exit 1; }
}

sg() { # name description -> id (creates it in $VPC if missing)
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
  local ud subnet=()
  ud=$(mktemp)
  printf '%s\n' "$5" > "$ud"
  [ -n "${SUBNET:-}" ] && subnet=(--subnet-id "$SUBNET")
  aws ec2 run-instances --image-id "$AMI" --instance-type "$2" --key-name "$KEY_NAME" \
    --security-group-ids "$3" --count "$4" "${subnet[@]}" \
    --block-device-mappings "[{\"DeviceName\":\"/dev/sda1\",\"Ebs\":{\"VolumeSize\":$DISK_GB,\"VolumeType\":\"gp3\",\"DeleteOnTermination\":true}}]" \
    --tag-specifications "$(tags instance "$1")" "$(tags volume "$1")" \
    --user-data "file://$ud" \
    --query 'Instances[].[InstanceId,PrivateIpAddress]' --output text
  rm -f "$ud"
}
