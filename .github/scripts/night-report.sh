#!/usr/bin/env bash
# One open issue for each job of `night.yml` that fails, assigned to the owner of the repository. The
# night where the job passes again closes it. A job that keeps failing opens nothing more.
set -euo pipefail

# `app/github-actions`, which is how `gh` shows this author, finds none
open=$(gh issue list --state open --author "github-actions[bot]" --limit 100 --json number,title)

while read -r job result; do
  title="Night: $job fails"
  issues=$(jq -r --arg title "$title" '.[] | select(.title == $title).number' <<<"$open" | xargs)
  echo "$job: $result ${issues:+(open: $issues)}"
  # a job that ran out of time is not a `failure` for GitHub, and did not pass
  if [[ $result != success && -z $issues ]]; then
    gh issue create --title "$title" --assignee "$OWNER" \
      --body "The job \`$job\` of \`night.yml\` failed: $RUN"$'\n\n'"This issue is closed by the first night where it passes."
  elif [[ $result == success ]]; then
    for issue in $issues; do gh issue close "$issue" --comment "It passes again: $RUN"; done
  fi
done < <(jq -r 'to_entries[] | "\(.key) \(.value.result)"' <<<"$NEEDS")
