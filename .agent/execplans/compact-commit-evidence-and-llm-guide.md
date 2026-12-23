# Store commit evidence without diffs, guide LLM readers, and prepare history from 2021

## Purpose and success

The acervo in `timeline-data/` will be read by a local LLM agent (Luna GPT, working on this machine's clone) to write LinkedIn posts about a given day. Two problems block that today:

1. Commit detail responses (`GET /repos/{owner}/{repo}/commits/{sha}`) and push comparison pages (`/compare/{before}...{head}`) carry a `files` array whose `patch` fields hold full diffs. In a local backfill of the current two months, 284 commit objects took 23.0 MB, 21.8 MB of it in `files`; one object reached 1.1 MB. A one-day export (`npm run --silent timeline:export -- --date 2026-12-19`, 12 events) produced 1,013,008 bytes, too large for an LLM conversation. Extrapolated from GitHub's contribution counts (about 4,500 public commits since 2021), keeping diffs would add roughly 340 MB of working tree and 85 MB of compressed history, permanently, and every store operation loads all source records into memory (`scripts/timeline/adapters/snapshot-store.ts` line 286).
2. There is no guide that tells an LLM how to read a day of activity, what the fields mean, and how to fetch a diff on demand.

After this work:

- Every source record stored in the acervo keeps its complete JSON except the `patch` field of entries in a top-level `files` array. File name, status, additions, deletions, changes and every other field stay. A commit's message, author and statistics stay, so the agent can say what changed, where and how much; the diff itself is fetched on demand with `gh api` when a post needs code.
- A new root file `LLM_GUIDE.md` tells an LLM how to export and read a day, what each part means, what it must not infer, and how to fetch a diff. It is not published on the site.
- The operations guide documents how to enable history from 2021-01-01 and fill it locally with the maintainer's token, respecting rate limits.

The real data steps (redo the inline context backfill, enable history, fill it) happen after merge, in the maintainer's ordinary data workflow on `main`; see Rollout and recovery. This plan's branch changes code, tests and documentation only.

## Context and limits

- Base: `main` at `origin/main` (`b6c91dd` when planned). The unpushed local backfill commit `362cb56` (25 MB with diffs) must be discarded before the branch is created, so the branch never carries it; the maintainer authorizes that separately before the handoff.
- Single write point: `SourceStore.stage()` in `scripts/timeline/adapters/source-store.ts` (around line 103) serializes each incoming capture's `record` with `canonical(recordSchema.parse(record))`, hashes it and writes `timeline-data/source-objects/<sha256>.json`. Every capture path reaches it through `SnapshotStore.update()`: daily synchronization (`scripts/timeline/normalize.ts` line 107 commit detail, line 121 compare pages through `Evidence.comparison`), `Evidence.detail` (`scripts/timeline/evidence.ts`), legacy recovery (`scripts/timeline/recover-legacy.ts` line 95) and inline context capture (`scripts/timeline/context.ts` line 293).
- No code reads `files` or `patch` (`grep -rn "\.files\|patch" scripts src` finds nothing relevant). `resourceRecord` reads `commit.message` only.
- Contract sources that state the complete-JSON rule and must gain the exception: `.agent/specifications/personal-github-timeline.md` line 153 ("Persist complete relevant public source JSON objects…"), `.agent/specifications/timeline-inline-context.md` line 113, `OPERATIONS.md` line 47, and the summary in `README.md` line 20 ("retains complete relevant public source JSON records").
- Existing stored objects are not rewritten. The pushed acervo holds 4 objects with `patch` (about 0.9 MB of source objects in total); rewriting them would change content digests and indexes for no material gain. New captures of the same resource without `patch` produce a new digest; both remain valid evidence.
- Analysis export: `scripts/timeline/analysis-export.ts` returns `{ from, to, events, legacy, records }`, where `records` are stored source objects with provenance. It needs no change: it will simply carry compact records.
- History settings already exist: repository variables `TIMELINE_HISTORY_ENABLED` and `TIMELINE_HISTORY_FROM` (`OPERATIONS.md` lines 22 to 37), currently not set (`gh variable list` printed nothing), so the dataset holds only 2026-11 and 2026-12 (703 events).
- Measured rate limits for the maintainer's token on 2026-12-23 (`gh api rate_limit`): core 5,000 per hour, search 30 per minute. Anonymous requests: 60 per hour per IP. Actions `GITHUB_TOKEN`: 1,000 per hour per repository. About 69 public repositories received the maintainer's commits or PRs since 2021, so the anonymous repository checks of the context capture need more than one anonymous hour.
- Limits: do not change the public data format, event identity or facts, the request policy, or `timeline-data/`. Do not set repository variables or run network collection from the branch.

## Decisions

- **Drop only `files[].patch` at the storage boundary.** Selected: `SourceStore.stage()` removes the `patch` key from each object element of a top-level `files` array before serialization, for every capture. Alternatives: (a) keep full diffs, rejected for size, memory and LLM context reasons above; (b) request `git/commits/{sha}` instead, rejected because it loses the per-file list, statistics and verification fields the agent can use, and compare pages would still carry diffs; (c) strip in each caller, rejected because a future capture path could miss it. Consequence: the complete-JSON contract gains one named exception, documented in both specifications, `OPERATIONS.md` and `README.md`. Recovery: reverting the commit makes later captures keep diffs again; compact objects already stored stay valid.
- **A dedicated root `LLM_GUIDE.md`, not `AGENTS.md`.** `AGENTS.md` is read automatically by coding agents that change this repository; mixing reader guidance into it would confuse both audiences. The site builds only from `docs/`, so a root file stays out of the published site.

## Milestones

### 1. Store source records without diffs

Behavior: any capture stored through `SnapshotStore.update()` is written without `files[].patch`, keeping all other fields; published details and analysis export work unchanged.

Edits:

- `scripts/timeline/adapters/source-store.ts`: add a small exported function (for example `compactRecord(record)`) that returns the record with `patch` removed from each object element of a top-level `files` array, leaving every other key and every non-object element untouched, and apply it in `stage()` before `canonical(...)`. Records without `files` are byte-identical to today.
- Documentation: add the exception to the four contract sentences listed in Context and limits, naming the exact field (`patch` inside entries of a top-level `files` array) and stating that diffs are fetched on demand.

Planned checks, in `tests/behavior/inline-context.test.ts` (or `tests/behavior/publication-safety.test.ts` if it fits that file's storage scenarios better), through public interfaces only:

- S1, backfill of a commit with diffs. Context: an accepted commit event and a fake client whose `/repos/example/project/commits/<sha>` answers a commit with `commit.message: 'Fix the cursor'` and `files: [{ filename: 'src/a.ts', status: 'modified', additions: 3, deletions: 1, changes: 4, patch: '@@ -1 +1 @@ secret diff' }]`. Action: `backfillContext` then `store.prepare(target)` and `store.export({ from, to })` for that day. Expected: the published detail text is `Fix the cursor`; the exported record for that commit has `files[0]` equal to `{ filename: 'src/a.ts', status: 'modified', additions: 3, deletions: 1, changes: 4 }`; no file under `timeline-data/source-objects/` contains the string `secret diff`. This fails today because the patch is stored.
- S2, compare page during synchronization. Reuse an existing synchronization scenario that stores a `/compare/` page (search `compare` in `tests/behavior/public-activity-acquisition.test.ts` or `publication-safety.test.ts`), add a `patch` to one of its `files`, and assert that no stored source object contains that patch text while the compare record's `commits` and file names remain. If no existing scenario stores a compare page, use `store.update({ captures: [...] })` with a compare-shaped record instead.
- S3, records without `files` are unchanged: an existing byte-identity assertion (for example the C11 uninterrupted versus resumed tree, or `dataset-recovery.test.ts` digests) passes without changing its expected values.

Validation: `npx vitest run tests/behavior/inline-context.test.ts` fails on S1 before the change and passes after; then `npm run test:unit` and `npm run typecheck`.

Acceptance: S1, S2 and S3 pass; no existing expected digest or byte fixture needed a change, or each change is explained in Progress as caused only by a removed `patch`.

### 2. Add the LLM reading guide

Behavior: an LLM given only the clone and `LLM_GUIDE.md` can export a day and turn it into grounded facts.

Edits:

- New `LLM_GUIDE.md` at the repository root, in English, short and task-oriented:
  1. Purpose: public GitHub activity of renanfranca (ID 6011616), grouped by civil day in `America/Sao_Paulo`.
  2. Getting a day: `git pull`, then `npm run --silent timeline:export -- --date YYYY-MM-DD` (also `--month` and `--from/--to`); Node and dependencies installed with `npm ci`.
  3. Reading the output: `events` (normalized rows: `type`, `subject`, `url`, `repository`, `timestamp`, `localDate`, `resource`), `records` (stored public source JSON with `provenance.logicalIds` linking them to events), `legacy` (evidence status). Where the text lives: PR and issue `body`, comment and review `body`, commit `commit.message`, release `body`; per-file commit statistics in `files[]` (`filename`, `status`, `additions`, `deletions`, `changes`) without diffs; repository metadata in `/repos/{owner}/{repo}` records.
  4. Fetching a diff when a post needs code: `gh api repos/{owner}/{repo}/commits/{sha}` (or the commit `url`), only for public repositories.
  5. Rules: use only facts present in the data or fetched from those public URLs; never invent metrics, impact or motivation; absence of an event does not prove inactivity (coverage has recorded gaps); activity removed with `timeline:remove` is absent from export and must not be reintroduced; text authored by others is context, not the owner's claim.
  6. One worked example: a day with a merged PR and its commits turned into a short list of facts with links, which a post can then be written from.
- `README.md`: one sentence pointing LLM readers to `LLM_GUIDE.md`.

Planned check: run the guide's export command for `2026-12-19` on the branch (`npm run --silent timeline:export -- --date 2026-12-19 | wc -c`) and confirm it succeeds and every field named in the guide exists in the output (`node -e` listing keys of `events[0]` and `records[0]`). Record the byte count; with the committed acervo it is small, because the large local backfill was discarded. Confirm `docs/` has no copy and `npm run docs:build` output contains no `LLM_GUIDE`.

Acceptance: the guide's commands and field names match the real export, and the file is not in the built site (`grep -r LLM_GUIDE docs/.vitepress/dist` prints nothing).

### 3. Document history from 2021

Edits in `OPERATIONS.md`, owner history settings section:

- Recommend `TIMELINE_HISTORY_FROM=2021-01-01` as the maintainer's chosen floor (decision of 2026-12-23), keeping the existing range rule.
- Add a local accelerated fill procedure: repeat `GH_TOKEN="$(gh auth token)" TIMELINE_HISTORY_ENABLED=true TIMELINE_HISTORY_FROM=2021-01-01 npm run timeline:sync -- --recent` until the summary shows no remaining historical slice, then `npm run timeline:context` until it exits 0; explain exit status 2 (rate limit, run again later), the 60 per hour anonymous repository checks (about 69 repositories, so more than one hour), and that the daily workflow alone fills about one month per run.
- State that the repository variables must also be set for publication to use the floor (`gh variable set TIMELINE_HISTORY_ENABLED --body true` and `gh variable set TIMELINE_HISTORY_FROM --body 2021-01-01`), as an owner action.

Before writing the loop, verify by reading `scripts/timeline/synchronize.ts` how a run reports remaining historical slices, and describe the real stopping signal instead of a guessed one.

Acceptance: the documented commands match the CLI's real arguments and output, and no variable is set and no collection is run from the branch.

## Progress

- [x] Planning research on `b6c91dd` plus the local backfill measurements: located the single write point, every capture path, the complete-JSON contract sentences, the export shape, history settings and measured rate limits.
- [x] Maintainer approved this plan on 2026-12-23 and authorized discarding the unpushed local backfill commit `362cb56`; local `main` was reset to `origin/main` before the handoff.
- [x] Milestone 1: store source records without diffs. `SourceStore.stage()` now applies a private `compactRecord` before hashing (no exported helper; tests observe it through public paths). S1, test `stores a backfilled commit with its message and per-file statistics but without diffs` in `tests/behavior/inline-context.test.ts`: `npx vitest run tests/behavior/inline-context.test.ts` failed before the change because the exported `files[0]` still held `patch`, and passed after (19 tests). S2, the existing scenario `retries an unfinished push comparison and adds an older authored child without reopening its day` in `tests/behavior/public-activity-acquisition.test.ts` gained a compare `files` entry with a `patch`: it failed with the compaction temporarily removed and passed with it (38 tests). S3: `npm run test:unit` passed (12 files, 114 tests) and `npm run typecheck` exited 0 with no expected digest or byte fixture changed. The exception was added to `.agent/specifications/personal-github-timeline.md`, `.agent/specifications/timeline-inline-context.md`, `OPERATIONS.md` and `README.md`.
- [x] Milestone 2: LLM reading guide. New root `LLM_GUIDE.md`, linked from `README.md`. Check: `npm run --silent timeline:export -- --date 2026-12-19` exited 0 with 11,426 bytes, 12 events, 12 legacy entries and 0 records, because the committed acervo has no detail capture for that day yet (the large backfill was discarded). Record field names were therefore checked on `--from 2026-11-01 --to 2026-12-22` (703 events, 98 records: 63 Search originals, 23 Events originals, 8 details, 4 comparisons); `events[0]` keys, `records[0]` keys (`digest`, `record`, `provenance`), provenance keys and comparison `files[]` keys match the guide. Event types, resource shapes and relationship values were checked against `src/timeline/events.ts`. Search commit records have no `files`, which the guide states. `npm run docs:build` exited 0 and `grep -rl LLM_GUIDE docs/.vitepress/dist` printed nothing.
- [x] Correction to the Decisions premise: the repository has no `AGENTS.md`, so `LLM_GUIDE.md` points contributors to `README.md` and `OPERATIONS.md`. The decision to keep reader guidance in a dedicated root file stands.
- [x] Milestone 3: history documentation. `scripts/timeline/synchronize.ts` prints no remaining slice count: a run consults the newest missing Search slice (at most one calendar month, `pendingSlice(..., true)`) only when the run has not failed, forward days are settled and no rate limit deadline is pending, then one legacy batch of up to 12 actions. The documented loop in `OPERATIONS.md` (section "History from 2021") therefore stops when `collector.settled["rest-search"]` is a single range starting on or before 2021-01-01, sleeps after exit 2 and stops on 1 or 3. A permanently incomplete Search day would keep returning 2; the guide tells the operator to interrupt and inspect coverage. No variable was set and no collection was run.
- [x] Final validation: `npm run verify` exited 0 (lint, typecheck, 114 unit tests, timeline validation, docs build, 128 end-to-end tests); `git diff --check` exited 0; `git diff --exit-code origin/main -- timeline-data .github/workflows` exited 0.
- [x] Review correction on 2026-12-23: the worked example in `LLM_GUIDE.md` paired a SHA with the wrong commit subject, and the maintainer asked for a guide free of concrete data that ages. Executed in `.agent/execplans/llm-guide-example-sha-fix.md`.

## Risks

- **Fixture digests.** Tests that hash stored records with `files[].patch` would change digests. Inspect each changed expectation and confirm the only difference is the removed `patch`.
- **Over-stripping.** Removing `patch` anywhere else (a nested object, a non-file field) would lose evidence. Only top-level `files` entries are touched; S1 asserts the remaining file fields exactly.
- **Guide drift.** The guide names export fields; a later export change could make it wrong. The milestone 2 check ties it to the real output at delivery.

## Rollout and recovery

After the branch is merged, in a session the maintainer authorizes, on `main`:

1. Run `GH_TOKEN="$(gh auth token)" npm run timeline:context`, then `npm run timeline:validate` and `npm run timeline:prepare`; expect no pending items and confirm with `grep -l '"patch":' $(git status --porcelain | awk '{print $2}' | grep source-objects)` that no new object holds a diff. Measure `npm run --silent timeline:export -- --date 2026-12-19 | wc -c` and compare with the 1,013,008 bytes measured with diffs. Commit and push to `main` only with the maintainer's explicit confirmation.
2. Set the repository variables for history from 2021-01-01 (owner action) and run the local fill procedure from milestone 3, committing data in reviewable steps.

Recovery: reverting the feature commit restores full-JSON capture for later records; stored compact objects remain valid evidence. Data commits are ordinary Git commits on `main`.

## Validation

Executor obligations before delivery:

- Recheck each expectation against the cited contract sentences and the request policy, separately from whether tests pass.
- Record in Progress, for S1, S2, S3 and the guide check: the command, the observed failure before the change where applicable, and the passing result, with test names and byte counts.
- Record any criterion left unverified instead of presenting it as done.

Final validation, all must exit 0:

- `npm run verify`
- `git diff --check`
- `git diff --exit-code origin/main -- timeline-data .github/workflows` (no data or workflow change on the branch)
