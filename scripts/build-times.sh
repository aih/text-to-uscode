#!/usr/bin/env bash
# Times recorded by GitHub for every pull request of this repository: when it was
# opened, its first and last commit, when it merged, and the minutes from first
# commit to opening. Cross-check for the hand-kept entries in BUILDLOG.md.
#
#   bash scripts/build-times.sh [owner/repo]
set -euo pipefail
repo="${1:-aih/text-to-uscode}"
printf 'PR\topened (UTC)\tfirst commit\tlast commit\tmerged\tcommits\ttitle\n'
gh api "repos/$repo/pulls?state=all&per_page=100&sort=created&direction=asc" \
  --jq '.[] | [.number, .created_at, (.merged_at // "-"), .title] | @tsv' |
  while IFS=$'\t' read -r n opened merged title; do
    commits=$(gh api "repos/$repo/pulls/$n/commits?per_page=100" --jq '[.[].commit.committer.date] | sort | [first, last, length] | @tsv')
    IFS=$'\t' read -r first last count <<<"$commits"
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$n" "$opened" "$first" "$last" "$merged" "$count" "$title"
  done
