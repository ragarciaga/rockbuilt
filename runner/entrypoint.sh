#!/usr/bin/env bash
# Registers one ephemeral runner, runs one job, exits (docs/RUNNER.md).
#   GITHUB_REPO   owner/name: a runner for one repository, or
#   GITHUB_ORG    an organization: a runner for its private repositories (its runner group decides which)
#   GITHUB_TOKEN  fine-grained token: Administration read and write on the repository, or
#                 Self-hosted runners read and write on the organization. Never reaches the job.
#   RUNNER_LABEL  the label CI asks for in the RB_RUNS_ON variable (default rb-runner)
#   RUNNER_NAME   name prefix (default rb); the host name is appended
set -euo pipefail

: "${GITHUB_TOKEN:?set GITHUB_TOKEN (see docs/RUNNER.md)}"
if [ -n "${GITHUB_ORG:-}" ]; then
  api="https://api.github.com/orgs/${GITHUB_ORG}/actions/runners/registration-token"
  url="https://github.com/${GITHUB_ORG}"
elif [ -n "${GITHUB_REPO:-}" ]; then
  api="https://api.github.com/repos/${GITHUB_REPO}/actions/runners/registration-token"
  url="https://github.com/${GITHUB_REPO}"
else
  echo "set GITHUB_REPO (owner/name) or GITHUB_ORG" >&2
  exit 1
fi

reg="$(curl -fsSL -X POST -H "Authorization: Bearer ${GITHUB_TOKEN}" -H "Accept: application/vnd.github+json" "$api" | jq -r .token)"
if [ -z "$reg" ] || [ "$reg" = "null" ]; then
  echo "could not get a registration token: check GITHUB_TOKEN's permissions" >&2
  exit 1
fi

# A restarted Docker container keeps its files: start every job from an empty work folder.
rm -rf /home/runner/_work
./config.sh --unattended --ephemeral --replace \
  --url "$url" --token "$reg" \
  --name "${RUNNER_NAME:-rb}-$(hostname)" \
  --labels "${RUNNER_LABEL:-rb-runner}" \
  --work _work

# The job runs code from pull requests: it must not see the token that registers runners.
exec env -u GITHUB_TOKEN ./run.sh
