#!/usr/bin/env bash
set -euo pipefail

status="${1:?acquisition exit status required}"
echo "acquisition=$status" >> "$GITHUB_OUTPUT"
if [ "$status" -ne 0 ]; then
  echo "Acquisition incomplete; preserving the validated partial snapshot. Retry affected windows." >> "$GITHUB_STEP_SUMMARY"
fi

npm run timeline:validate
git fetch origin main
test "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)"
git add -- timeline-data/manifest.json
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

if [ ! -e timeline-data/release-evidence.json ]; then
  echo "Publication skipped: verified November 2026 GH Archive and REST evidence is missing." >> "$GITHUB_STEP_SUMMARY"
  echo "eligible=false" >> "$GITHUB_OUTPUT"
else
  npm run timeline:validate -- --release
  echo "eligible=true" >> "$GITHUB_OUTPUT"
fi
