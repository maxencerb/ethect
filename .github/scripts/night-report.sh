#!/usr/bin/env bash
# One open issue for each job of `night.yml` that fails, assigned to the owner of the repository. The
# night where the job passes again closes it. A job that keeps failing opens nothing more.
#
# An issue that is open ends with the wallets that have a newer version, as this night found them. They
# open no issue by themselves: they are news, and nothing failed.
set -euo pipefail

mark="<!-- wallets -->"
news=$(jq -r '.drift.outputs.news // ""' <<<"$NEEDS")

# `app/github-actions`, which is how `gh` shows this author, finds none
open=$(gh issue list --state open --author "github-actions[bot]" --limit 100 --json number,title,body)

# What an issue says, then the news of this night in the place of those of the night before
with_news() {
  printf '%s' "${1%%$'\n\n'"$mark"*}"
  if [[ -n $news ]]; then printf '\n\n%s\n%s' "$mark" "$news"; fi
}

while read -r job result; do
  title="Night: $job fails"
  issues=$(jq -r --arg title "$title" '.[] | select(.title == $title).number' <<<"$open" | xargs)
  echo "$job: $result ${issues:+(open: $issues)}"
  # a job that ran out of time is not a `failure` for GitHub, and did not pass
  if [[ $result != success && -z $issues ]]; then
    gh issue create --title "$title" --assignee "$OWNER" \
      --body "$(with_news "The job \`$job\` of \`night.yml\` failed: $RUN"$'\n\n'"This issue is closed by the first night where it passes.")"
  elif [[ $result == success ]]; then
    for issue in $issues; do gh issue close "$issue" --comment "It passes again: $RUN"; done
  else
    for issue in $issues; do
      body=$(jq -r --argjson number "$issue" '.[] | select(.number == $number).body' <<<"$open" | tr -d '\r')
      said=$(with_news "$body")
      if [[ $said != "$body" ]]; then gh issue edit "$issue" --body "$said"; fi
    done
  fi
done < <(jq -r 'to_entries[] | "\(.key) \(.value.result)"' <<<"$NEEDS")
