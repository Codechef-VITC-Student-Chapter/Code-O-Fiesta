#!/usr/bin/env bash
# Deletes everything aws-launch.sh created: the VMs (and their disks), the
# Elastic IP and the security groups. Run in AWS CloudShell:
#
#   NAME=codeofiesta REGION=ap-south-1 bash aws-teardown.sh
#
# All data on the VMs, including the contest database, is lost. Take a
# mongodump first if you need it.
set -euo pipefail

NAME=${NAME:-codeofiesta}
REGION=${REGION:-${AWS_REGION:-$(aws configure get region || true)}}
REGION=${REGION:?set REGION, e.g. REGION=ap-south-1}
export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION

IDS=$(aws ec2 describe-instances \
  --filters "Name=tag:Project,Values=$NAME" "Name=instance-state-name,Values=pending,running,stopping,stopped" \
  --query 'Reservations[].Instances[].[InstanceId,Tags[?Key==`Name`]|[0].Value]' --output text)
EIPS=$(aws ec2 describe-addresses --filters "Name=tag:Project,Values=$NAME" \
  --query 'Addresses[].AllocationId' --output text)

echo "In $REGION, stack \"$NAME\":"
echo "${IDS:-  (no instances)}"
echo "Elastic IPs: ${EIPS:-none}"
SGS=$(aws ec2 describe-security-groups \
  --filters "Name=group-name,Values=$NAME-app,$NAME-judge0,$NAME-judge0-worker" \
  --query 'SecurityGroups[].GroupId' --output text)
echo "Security groups: ${SGS:-none} (and any rules in other groups that allow them)"
read -r -p "Delete all of this? Type the stack name ($NAME) to confirm: " answer
[ "$answer" = "$NAME" ] || { echo "Cancelled."; exit 1; }

INSTANCE_IDS=$(echo "$IDS" | awk 'NF {print $1}' | xargs)
if [ -n "$INSTANCE_IDS" ]; then
  echo "Terminating $INSTANCE_IDS"
  aws ec2 terminate-instances --instance-ids $INSTANCE_IDS >/dev/null
  aws ec2 wait instance-terminated --instance-ids $INSTANCE_IDS
fi

for alloc in $EIPS; do
  echo "Releasing Elastic IP $alloc"
  aws ec2 release-address --allocation-id "$alloc"
done

# A group can't be deleted while a rule (in any group) allows traffic from it:
# for example the Judge0 main's group allowing 5432/6379 from added workers.
# Remove just those rules; every other rule stays.
for sg in $SGS; do
  for ref in $(aws ec2 describe-security-groups --filters "Name=ip-permission.group-id,Values=$sg" \
      --query 'SecurityGroups[].GroupId' --output text); do
    rules=$(aws ec2 describe-security-group-rules --filters "Name=group-id,Values=$ref" \
      --query "SecurityGroupRules[?!IsEgress && ReferencedGroupInfo.GroupId=='$sg'].SecurityGroupRuleId" \
      --output text)
    if [ -n "$rules" ]; then
      echo "Removing rules in $ref that allow $sg: $rules"
      aws ec2 revoke-security-group-ingress --group-id "$ref" --security-group-rule-ids $rules >/dev/null
    fi
  done
done
for sg in $SGS; do
  echo "Deleting security group $sg"
  aws ec2 delete-security-group --group-id "$sg"
done

echo "Done. Nothing from stack \"$NAME\" is left running in $REGION."
