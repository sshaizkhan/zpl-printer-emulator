#!/usr/bin/env bash
# Usage: scripts/commit-changes.sh <message>
# Commits the changed files on GitHub, on top of the current commit, and prints the new commit.
# GitHub signs a commit that is made this way. It is on no branch yet.
set -euo pipefail

api="repos/$GITHUB_REPOSITORY/git"
parent=$(git rev-parse HEAD)
tree=$(
  git diff --name-only | while read -r file; do
    jq -n --arg path "$file" --rawfile content "$file" '{ $path, mode: "100644", type: "blob", $content }'
  done | jq -s --arg base "$(git rev-parse 'HEAD^{tree}')" '{ base_tree: $base, tree: . }' |
    gh api "$api/trees" --input - --jq .sha
)
gh api "$api/commits" -f "message=$1" -f "tree=$tree" -f "parents[]=$parent" --jq .sha
