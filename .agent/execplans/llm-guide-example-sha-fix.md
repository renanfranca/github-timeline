# Make the LLM guide free of concrete data that ages

## Purpose and success

`LLM_GUIDE.md` teaches a local LLM (Luna GPT) how to read a day of the timeline export and to state only facts present in it. Review found that its worked example copies real data (a date, a repository, PR numbers, titles and commit SHAs) and that one SHA is even paired with the wrong commit subject. Real data in a guide ages and needs maintenance; the maintainer asked for a guide that does not.

After this work the guide describes the method and the data shape without real values that can drift:

- the worked example uses placeholders (`<owner>/<repo>`, `#<n>`, `<sha>`, `YYYY-MM-DD`) and shows the method: select the day's events, join `records` through `provenance.logicalIds`, list grounded facts with links;
- the export command uses `--date YYYY-MM-DD`;
- the Node.js requirement points to `.nvmrc` instead of naming a version;
- the full enumeration of event `type` values and `resource` shapes is replaced by a pointer to `src/timeline/events.ts`, the authoritative definition, keeping only the concepts the reader needs (what `type`, `resource` and `relationship` mean, with one or two illustrative values).

All other guidance (where text lives in records, fetching diffs on demand, the rules) stays.

## Context and limits

- The work continues the existing, already pushed branch `feat/compact-commit-evidence` (commits `e6a6ddf` and `2c74c92`, not yet in a pull request), because it corrects that branch's new file. Do not create a new branch from `main`: when the create-git-branch skill runs, keep `feat/compact-commit-evidence`.
- Lines with concrete data found during planning (read-only `grep -n "2026\|24\|kof\|renanfranca/" LLM_GUIDE.md`): line 11 (`Node.js 24`), line 15 (`--date 2026-12-19`), lines 74 to 86 (worked example with real repository, PRs #63 and #64, subjects and SHAs; line 80 pairs SHA `c6e2a2e…` with the subject of commit `932182…`). The type and resource enumerations are in the "Reading the output" section.
- Stable facts that may stay: the owner `renanfranca` and numeric ID `6011616`, the time zone `America/Sao_Paulo`, the `timeline:export` options, the five top-level export keys, the `provenance` keys, the record kinds and legacy statuses. These are contracts of this repository, not sample data.
- `.nvmrc` exists at the root and `package.json` declares `engines.node` `>=24 <25`.
- Only `LLM_GUIDE.md` and the ExecPlans change. No code, data or workflow change.
- `npm` needs Node on `PATH` (for example `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$PATH"` on the maintainer's machine).

## Milestones

### 1. Remove concrete data from the guide

Edits in `LLM_GUIDE.md`:

- "Getting a day": `--date YYYY-MM-DD`; "with the Node.js version in `.nvmrc` and dependencies installed (`npm ci`)".
- "Reading the output": replace the list of every `type` and every `resource` shape with a short explanation and a pointer: the authoritative types, resource shapes and relationship values are in `src/timeline/events.ts`; read it when a value is unfamiliar. Keep one or two examples per concept only if they illustrate meaning (for example `{ sha }` for a commit).
- "Worked example": rewrite with placeholders only. Show a day with a merged PR and its commits as an abstract table (`pr_merged` | `<PR title>` | `https://github.com/<owner>/<repo>/pull/<n>`; `commit` | `<first line of the message>` | `.../commit/<sha>`), then the method to produce grounded facts, then the facts as templates (for example "On `<localDate>`, renanfranca merged PR #`<n>` in `<owner>/<repo>`: `<title>`"). No real date, repository, number, title or SHA.
- Add a Progress line to `.agent/execplans/compact-commit-evidence-and-llm-guide.md` noting this review correction and pointing to this plan.

Planned checks:

- No sample data remains. Expected: each command prints nothing.
  - `grep -nE '[0-9a-f]{40}' LLM_GUIDE.md` (no SHA)
  - `grep -nE '20[0-9]{2}-[0-9]{2}-[0-9]{2}' LLM_GUIDE.md` (no concrete date)
  - `grep -nE 'kof|/pull/[0-9]|#[0-9]|Node\.js [0-9]' LLM_GUIDE.md` (no real repository, PR number or pinned version)
- Stable contracts still match the code. `test -f src/timeline/events.ts && test -f .nvmrc` exits 0; every export key, provenance key, record kind and legacy status the guide names still appears in a real export: run `npm run --silent timeline:export -- --from 2026-11-01 --to 2026-12-22` into a temporary file and list `Object.keys` of the root, of `events[0]`, of `records[0]` and of `records[0].provenance`, plus the distinct `provenance.kind` and `legacy[].status` values, and compare them with the guide's text. Record the output in Progress.

Acceptance: the three greps print nothing, the contract check matches, and `git diff origin/feat/compact-commit-evidence --stat` lists only `LLM_GUIDE.md` and the two ExecPlan files.

## Progress

- [x] Planning on 2026-12-23: review ran `npm run --silent timeline:export -- --date 2026-12-19` and found the worked example's SHA `c6e2a2e…` paired with the subject of commit `932182…`; the maintainer then asked to drop concrete data from the guide entirely instead of correcting it.
- [x] Maintainer approved this plan on 2026-12-23.
- [x] Milestone 1: remove concrete data and record the check results. `LLM_GUIDE.md` now uses `--date YYYY-MM-DD`, points to `.nvmrc` for the Node.js version, gives one example each for `type` and `resource` and points to `src/timeline/events.ts` for the full lists, and the worked example uses only placeholders plus the join method. Beyond the plan, the `id` example `repo:1378454064:commit:<sha>` carried a real repository ID and became `repo:<repositoryId>:commit:<sha>` (format checked in `src/timeline/events.ts`, line 95). The three greps printed nothing. `test -f src/timeline/events.ts && test -f .nvmrc` exited 0. `npm run --silent timeline:export -- --from 2026-11-01 --to 2026-12-22` exited 0 (703 events, 98 records, 627 legacy entries): root keys `from`, `to`, `events`, `legacy`, `records`; `events[0]` keys `id`, `timestamp`, `localDate`, `actor`, `relationship`, `repository`, `sourceRefs`, `url`, `subject`, `type`, `resource` (`author` present on other events); `records[0]` keys `digest`, `record`, `provenance`; events are newest first. Finding: `provenance` is an array (up to 2 entries per record), not an object, so `provenance.logicalIds` in this plan was imprecise; each entry has `source`, `identity`, `day`, `capturedAt`, `kind`, `logicalIds`, and the guide now says the join goes through the `logicalIds` of any `provenance` entry (89 of 98 records join to an event of the range). Observed `kind` values `original`, `detail`, `comparison`; `later-recovery` is written by `scripts/timeline/recover-legacy.ts`. Observed legacy statuses `recovered`, `missing`; `unavailable` is in `legacySourcesSchema` (`scripts/timeline/adapters/source-store.ts`). Real `ref_deleted` events have the branch name as `subject` and the repository URL as `url`, matching the example table. Progress line added to `.agent/execplans/compact-commit-evidence-and-llm-guide.md`.
- [x] Final validation: the three greps printed nothing; `npm run lint` exited 0; `npm run docs:build` exited 0 and `grep -rl LLM_GUIDE docs/.vitepress/dist` printed nothing; `git diff --check` exited 0; `git diff --exit-code origin/main -- timeline-data .github/workflows` exited 0; `git diff origin/feat/compact-commit-evidence --stat` listed only `LLM_GUIDE.md` and the two ExecPlan files. Nothing left unverified.

## Validation

Executor obligations: recheck each statement that remains in the guide against the export or `src/timeline/events.ts`, record the commands and outputs of the planned checks in Progress, and report anything left unverified.

Final validation, all must exit 0 or print nothing as stated:

- the planned checks above
- `npm run lint`
- `npm run docs:build`, then `grep -rl LLM_GUIDE docs/.vitepress/dist` prints nothing
- `git diff --check`
- `git diff --exit-code origin/main -- timeline-data .github/workflows`

The full `npm run verify` is not required: only Markdown changes, and the branch passed it at `2c74c92`.
