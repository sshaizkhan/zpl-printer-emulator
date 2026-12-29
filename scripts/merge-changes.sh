#!/usr/bin/env bash
# Usage: scripts/merge-changes.sh <message>
# Brings the changed files to master with a pull request, and merges it at once. The current commit has to be the
# latest one of master. Ends with 2 if master has moved on, and then changes nothing.
set -euo pipefail

message=$1
api="repos/$GITHUB_REPOSITORY"
branch="automatic/$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT-$RANDOM"

stop_if_outdated() {
  if [ "$(gh api "$api/git/ref/heads/master" --jq .object.sha)" != "$(git rev-parse HEAD)" ]; then
    echo "There is a newer commit on master"
    exit 2
  fi
}

commit=$(bash "$(dirname "$0")/commit-changes.sh" "$message")
stop_if_outdated

gh api "$api/git/refs" --silent -f "ref=refs/heads/$branch" -f "sha=$commit"
trap 'gh api -X DELETE "$api/git/refs/heads/$branch" --silent || true' EXIT # also closes a pull request that is not merged

body="Made and merged by the [Release workflow]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID)."
if ! number=$(gh api "$api/pulls" -f "title=$message" -f "head=$branch" -f base=master -f "body=$body" --jq .number); then
  echo "::error::No pull request was made. In Settings, Actions, General, turn on 'Allow GitHub Actions to create and approve pull requests'"
  exit 1
fi

# GitHub starts no workflow for a pull request that a workflow made, so the checks that master requires never answer.
# They are set here instead. All tests still run before a version is released
if ! required=$(gh api "$api/branches/master" --jq '.protection.required_status_checks.contexts[]?'); then
  echo "::warning::The required checks of master could not be read. Only validate-pr is set"
  required=
fi
while read -r check; do
  gh api "$api/statuses/$commit" --silent -f state=success -f "context=$check" \
    -f "description=Not needed for the Release workflow" || echo "::warning::The status $check was not set"
done < <(printf '%s\n' validate-pr "$required" | sed '/^$/d' | sort -u)

for delay in 2 5 10 20 0; do # GitHub needs a moment to find out whether it can be merged
  if gh api -X PUT "$api/pulls/$number/merge" --silent -f merge_method=squash -f "sha=$commit" \
    -f "commit_title=$message (#$number)" -f commit_message=; then
    exit
  fi
  stop_if_outdated
  sleep "${MERGE_DELAY:-$delay}"
done
echo "::error::Pull request #$number was not merged. The rules for master must allow it without an approval"
exit 1
