#!/usr/bin/env bash
# One open issue for each job of `night.yml` that fails, assigned to the owner of the repository. The
# night where the job passes again closes it. A job that keeps failing opens nothing more.
set -euo pipefail

open=$(gh issue list --state open --author app/github-actions --limit 100 --json number,title)

while read -r job result; do
  title="Night: $job fails"
  issue=$(jq -r --arg title "$title" 'map(select(.title == $title))[0].number // empty' <<<"$open")
  echo "$job: $result ${issue:+(#$issue)}"
  # a job that ran out of time is not a `failure` for GitHub, and did not pass
  if [[ $result != success && -z $issue ]]; then
    gh issue create --title "$title" --assignee "$OWNER" \
      --body "The job \`$job\` of \`night.yml\` failed: $RUN"$'\n\n'"This issue is closed by the first night where it passes."
  elif [[ $result == success && -n $issue ]]; then
    gh issue close "$issue" --comment "It passes again: $RUN"
  fi
done < <(jq -r 'to_entries[] | "\(.key) \(.value.result)"' <<<"$NEEDS")
