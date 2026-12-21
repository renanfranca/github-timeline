#!/usr/bin/env bash
set -euo pipefail

status="${1:?acquisition exit status required}"
echo "acquisition=$status" >> "$GITHUB_OUTPUT"
case "$status" in
  0|2|3) ;;
  *) echo "Collection failed before a publishable snapshot could be established." >> "$GITHUB_STEP_SUMMARY"; exit 1 ;;
esac
if [ "$status" -ne 0 ]; then
  echo "Acquisition incomplete; preserving the validated partial snapshot. Retry affected days." >> "$GITHUB_STEP_SUMMARY"
fi

npm run timeline:validate
git fetch origin main
test "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)"
git add -- timeline-data/manifest.json
for directory in source-objects source-indexes; do
  if [ -n "$(git status --porcelain --untracked-files=all -- "timeline-data/$directory")" ]; then
    git add -A -- "timeline-data/$directory"
  fi
done
if [ -n "$(git status --porcelain --untracked-files=all -- timeline-data/objects)" ]; then
  git add -A -- timeline-data/objects
fi
if ! git diff --cached --quiet; then
  git config user.name 'github-actions[bot]'
  git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
  git commit -m 'chore: update timeline data'
  git push origin HEAD:main
  echo "Validated collection snapshot persisted." >> "$GITHUB_STEP_SUMMARY"
else
  echo "Collection produced no material snapshot change." >> "$GITHUB_STEP_SUMMARY"
fi
test -z "$(git status --porcelain --untracked-files=all)"
test "$(git rev-parse HEAD)" = "$(git ls-remote origin refs/heads/main | cut -f1)"
echo "commit=$(git rev-parse HEAD)" >> "$GITHUB_OUTPUT"

if [ "$status" -eq 3 ]; then
  echo "Publication blocked: correct the requested history variables and rerun." >> "$GITHUB_STEP_SUMMARY"
  echo "eligible=false" >> "$GITHUB_OUTPUT"
else
  echo "eligible=true" >> "$GITHUB_OUTPUT"
fi
if [ "${TIMELINE_HISTORY_ENABLED:-}" = "true" ]; then
  echo "Historical REST Search is enabled. GH Archive requires the manual query/import procedure in OPERATIONS.md." >> "$GITHUB_STEP_SUMMARY"
fi
