# Enable the structural sensors and refactor tests and small files

## Purpose and success

Rung 2 of the sensor ladder adopted from `katacombs-kata-ts` is structural lint: six ESLint rules that flag long functions, long files, high complexity, long parameter lists, deep nesting and too many statements. Rungs 1 and 3 are already on `main`: duplication and secret sensors, and a Claude Code hook (`.claude/settings.json`) that runs ESLint, `jscpd` and `gitleaks` on every touched file and blocks until the findings are fixed. Once this plan lands, that same hook and `npm run verify` (which CI runs) also enforce the structural rules, with no change to the hook.

After this plan:

- `eslint.config.js` turns on the six rules as errors at the calibrated thresholds below, for every `.js`, `.mjs`, `.ts` and `.vue` file.
- The only files exempt are the four large collector files that later plans refactor. They are listed in one block named for that purpose, and nothing else is in it.
- Every test file and every other production file passes the rules, with behavior unchanged. The test names and counts stay the same, and the published data is byte for byte identical.

Observable success: `npx eslint .` exits 0, and the hook blocks a new long function in any non‑exempt file. Probe P1 below shows this.

## Context and limits

Repository root: `/home/renanfranca/projects/github-timeline`, a VitePress and Vue site with a TypeScript collector under `scripts/timeline/`. Shell setup before `npm`: `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$PATH"` (or `source ~/.nvm/nvm.sh && nvm use`).

**Thresholds.** The maintainer approved these on 2026-12-24, calibrated so the tightest value leaves fewer than about 20 findings. The reference value is in parentheses.

- `max-lines-per-function`: 40 (25), `skipBlankLines` and `skipComments` true.
- `max-lines`: 200 (150), `skipBlankLines` true, `skipComments` false.
- `complexity`: 20 (5).
- `max-params`: 4 (4).
- `max-depth`: 4 (2).
- `max-statements`: 25 (15).

Use core ESLint rule names, as the reference does in `$HOME/projects/katacombs-kata-ts/eslint.config.mjs`. For `tests/**` turn `max-lines-per-function` and `max-statements` off. The other four rules still apply to tests, `max-lines` included, which is the reference's `specSuiteRules`. `scripts/eslint-sensor-formatter.mjs` and `scripts/sensor-guides.mjs` already map all six rule ids to the guides in `scripts/guides/structural.mjs`. Nothing needs adding there.

**Measured on `main` at `0676f68`, 2026-12-25.** I applied those rules through a temporary config that was deleted afterwards. That gave 88 findings. This plan fixes these 29:

- `docs/components/Timeline.vue`:
  - 42: complexity 21.
  - 96: `loadBatch` has 28 statements.
  - File: 345 lines.
- `scripts/timeline/adapters/github-rest.ts:83`: `request` has 60 lines, complexity 37 and 45 statements.
- `scripts/timeline/evidence.ts:32`: `captures` has 8 parameters. The call sites are in `scripts/timeline/import-history.ts:67` and `scripts/timeline/synchronize.ts:168,238`.
- `scripts/timeline/import-history.ts:13`: `importHistory` has 76 lines, 59 statements and complexity 40.
- `scripts/timeline/recover-legacy.ts`:
  - 20: `recoverLegacy` has 97 lines, 9 parameters, 53 statements and complexity 39.
  - 23: the `feed` callback type has 5 parameters.
  - Its only caller is `synchronize.ts:341`.
- `src/timeline/events.ts:138`: `sameAction` has complexity 21.
- `src/timeline/markdown.ts:19,23`: two markdown-it render rule callbacks with 5 parameters each. See Decisions.
- `src/timeline/reconcile.ts:22`: `reconcile` has 69 lines, 49 statements and complexity 31.
- Test file length, with the line count in parentheses. Each file needs splitting:
  - `tests/behavior/calendar-and-selection.test.ts` (221).
  - `tests/behavior/dataset-recovery.test.ts` (460).
  - `tests/behavior/inline-context.test.ts` (542).
  - `tests/behavior/public-activity-acquisition.test.ts` (1166).
  - `tests/e2e/timeline-activity-filters.spec.ts` (660), plus complexity 28 at line 332.
  - `tests/e2e/timeline-coverage.spec.ts` (230).
  - `tests/e2e/timeline-feed.spec.ts` (257).
  - `tests/e2e/timeline-inline-context.spec.ts` (253).
  - `tests/e2e/timeline-navigation.spec.ts` (284).

The other 59 findings are in `scripts/timeline/context.ts`, `scripts/timeline/synchronize.ts`, `scripts/timeline/adapters/snapshot-store.ts` and `scripts/timeline/normalize.ts`. Those four files are the pending refactor list and stay exempt. Edits this plan makes inside `synchronize.ts`, at the `captures` and `recoverLegacy` call sites, must not add findings elsewhere. The file stays exempt.

**Test discovery.** Vitest runs `tests/behavior/**/*.test.ts` (`vitest.config.*`). Playwright runs `tests/e2e/` in the projects `desktop` and `mobile`, so every e2e test counts twice. On `main` that is 124 unit tests and 128 e2e runs. Split files must keep these suffixes so they are still found. Shared helpers go in `tests/fixtures/`, which today holds `activity.ts` with 18 lines and `browser-data.ts` with 67. Fixture files are also limited to 200 lines.

**Coverage of the production files.** Each production file in scope already has behavior tests:

| File | Tests |
|---|---|
| `github-rest.ts` | `public-activity-acquisition`, `historical-import`, `inline-context`, `publication-*` |
| `evidence.ts` | `dataset-recovery` |
| `import-history.ts` | `historical-import` |
| `recover-legacy.ts` | Through `synchronize`, in the legacy tests of `public-activity-acquisition` |
| `events.ts` | Many tests |
| `markdown.ts` | `markdown-rendering` |
| `reconcile.ts` | `event-reconciliation`, `public-activity-acquisition` |
| `Timeline.vue` | `timeline-processing` plus all e2e |

These refactors change structure, not behavior, so they need no new tests. The exception is a branch no test exercises. If you find one, add a behavior test before you move it, and record it in Progress.

**Limits:**

- Do not change any test assertion, any test name, or how many tests exist.
- Do not change `timeline-data/`, `.github/workflows/`, `scripts/guides/`, `scripts/sensor-guides.mjs`, `scripts/eslint-sensor-formatter.mjs` or `.jscpd.json`.
- Do not change `docs/components/TimelineDay.vue`, `TimelineEvent.vue` or `TimelineFilters.vue`, unless a component you extract from `Timeline.vue` lands beside them.
- Do not raise a threshold, disable a rule, or add an `eslint-disable` comment. The only exceptions are the pending list and the markdown-it exception, both under Decisions.
- `AGENTS.md` forbids these without the maintainer's approval.
- The custom rules `no-commented-out-code` and `no-mocking-library` come in a later plan.

## Definitions

- **Pending refactor list:** one config object in `eslint.config.js` whose `files` names the four collector files above and turns the six rules off for them. Each later plan refactors one file and removes it from the list. The list must only shrink.

## Milestones

### Milestone 1: baseline evidence and the rules on

Record the evidence first, before you edit anything:

1. **Unit test names.** Run `npx vitest list > "$CLAUDE_JOB_DIR/tmp/unit-before.txt"`, or `/tmp` outside a job. Each line is `file > ... > name`. Then strip the file prefix and sort into `unit-names-before.txt`. Record the counts: 124 tests in 12 files.
2. **E2E test names.** Run `npx playwright test --list`. Normalize to `project > title path` without the file, sort, and save as `e2e-names-before.txt`. Record 128 runs.
3. **Data hash.** Run `npm run timeline:prepare`, then `find docs/public/data -type f | sort | xargs sha256sum > data-before.txt`. `docs/public/data/` is gitignored output generated from `timeline-data/`.

Then edit `eslint.config.js`:

- After the existing entries, add one object for `**/*.{js,mjs,ts,vue}` with the six rules as `error` at the thresholds above.
- Add one object for `tests/**` that turns `max-lines-per-function` and `max-statements` off.
- Add the pending refactor list. It holds every file that still has a finding at this point: the four collector files plus every in‑scope file. Give it a one-line comment saying that files leave it as they are refactored and never join it.
- Add the markdown exception from Decisions.

Acceptance:

- `npx eslint .` exits 0.
- Probe P1:
  - Write `scripts/probe-long.ts` with a 45-line function body of plain statements.
  - `npx eslint scripts/probe-long.ts` reports `max-lines-per-function` and exits 1.
  - Piping `{"session_id":"probe","tool_name":"Write","tool_input":{"file_path":"scripts/probe-long.ts"}}` into `node .claude/hooks/post-edit-sensor.mjs` prints `EDIT SENSORS: eslint FAIL`, the finding and the `LONG-FUNCTION` guide, and exits 2.
  - Delete the probe.
- Probe P2, to prove the exemption is as narrow as intended:
  - `npx eslint --print-config scripts/timeline/synchronize.ts | jq '.rules["max-lines-per-function"]'` prints the rule as off (`0` or `"off"`).
  - `npx eslint --print-config scripts/sensor-report.mjs | jq '.rules["max-lines-per-function"]'` prints it as an error (`2` with `max` 40).
  - Repeat the second check for each in‑scope file when it leaves the list.

### Milestone 2: split the unit test files

Split each of these by behavior into files of at most 200 counted lines. Name each new file for the behavior it covers, for example `tests/behavior/legacy-recovery.test.ts`:

- `calendar-and-selection`
- `dataset-recovery`
- `inline-context`
- `public-activity-acquisition`

Move shared constants and helpers into `tests/fixtures/` modules named for what they build, for example `tests/fixtures/github-rest-fakes.ts`. Do not duplicate them across files: `jscpd` runs in `verify` with `minTokens` 70 and will flag copies. Remove each file from the pending list as it passes.

The guide `long-file` applies here: split along behaviors that change together, not at line 200.

Acceptance:

- `npx eslint tests/behavior tests/fixtures` exits 0.
- `npm run dup:sensor` passes.
- `npm run test:unit` passes.
- `npx vitest list`, normalized as in milestone 1, is identical to `unit-names-before.txt`: `diff` is empty and the count is 124. If a name appears twice in different files, the diff still compares the multiset, because the list is sorted, not deduplicated.

### Milestone 3: split the e2e specs and flatten the complex test

Split these the same way:

- `timeline-activity-filters`
- `timeline-coverage`
- `timeline-feed`
- `timeline-inline-context`
- `timeline-navigation`

Shared page helpers go to `tests/fixtures/` or a new `tests/e2e/support/*.ts` module. A `.ts` without `.spec` is not collected by Playwright. Check `testMatch` in `playwright.config.*` before relying on that.

The arrow function at `timeline-activity-filters.spec.ts:332` has complexity 28. Bring it under 20 by extracting named helpers for its branches, with the assertions unchanged. If the branching is a parameterized loop over cases, prefer a data table with one helper.

Acceptance:

- `npx eslint tests` exits 0.
- `npm run dup:sensor` passes.
- `npm run test:e2e` passes.
- The normalized `npx playwright test --list` equals `e2e-names-before.txt`, with 128 runs.

### Milestone 4: refactor the small production files

Work one file at a time. For each file, refactor, run its covering tests, then remove it from the pending list. Order and intent:

1. `src/timeline/events.ts` `sameAction`: name the conditions (Decompose Conditional), or replace a per-type chain with a lookup.
2. `scripts/timeline/evidence.ts` `captures`: introduce a parameter object, for example `{ source, identity, timestamp, record, events, suppressed, retryable, gaps }`, or `(source, identity, record, flags)`. Choose what reads best at the three call sites. Update `import-history.ts:67` and `synchronize.ts:168,238`.
3. `src/timeline/reconcile.ts` `reconcile`: extract a function per job.
4. `scripts/timeline/adapters/github-rest.ts` `request`: split phases, such as building the request, rate limit and retry handling, and interpreting the response. Keep `retryAt` and `publicRetryAt` behavior exactly. `tests/behavior/public-activity-acquisition` and the anonymous limit tests cover it.
5. `scripts/timeline/import-history.ts` `importHistory`: extract per job.
6. `scripts/timeline/recover-legacy.ts` `recoverLegacy`: introduce a parameter object for the nine parameters. The `search` and `feed` acquisition functions plus `poll` travel together. Then extract per job. Update `synchronize.ts:341`.
7. `docs/components/Timeline.vue`: move the feed loading and selection logic out of the SFC into one or more composables under `docs/components/timeline/`, for example `use-feed.ts`, or into child components. The goal is that `Timeline.vue` stays at or under 200 counted lines and that the functions at lines 42 and 96 pass.
   - `tests/behavior/timeline-processing.test.ts` mocks `./timeline/data-access`, `vitepress` and `src/timeline/filters` by module path. Keep those imports reachable from the new modules so the mocks still apply.
   - Run that test and the e2e suite.

Acceptance:

- `npx eslint .` exits 0.
- The pending list names exactly `scripts/timeline/context.ts`, `scripts/timeline/synchronize.ts`, `scripts/timeline/adapters/snapshot-store.ts` and `scripts/timeline/normalize.ts`.
- `npm run test:unit` and `npm run test:e2e` pass, with the name lists still identical to the baseline.
- Run `npm run timeline:prepare` and hash `docs/public/data` again. `diff data-before.txt data-after.txt` must be empty.
- Re-run the milestone 1 measurement command from Validation: the in‑scope files report 0 findings, and the four pending files report no more than the 59 measured.

### Milestone 5: document and close

Add one sentence to `AGENTS.md` under Sensors: the pending refactor list in `eslint.config.js` only shrinks, and adding a file to it needs the maintainer's approval. Update Progress with the evidence for each criterion.

## Decisions

- **Rules on now, with a shrinking pending list.** The maintainer chose this on 2026-12-25 over refactoring everything first. New and refactored code is protected immediately. The four collector files hold 59 of the 88 findings and get one plan each.
- **Test files keep `max-lines` at 200 and are split by behavior.** Chosen by the maintainer on 2026-12-25, as in the reference. Function length and statement count stay off for tests, also as in the reference.
- **Custom rules later.** `no-commented-out-code` and `no-mocking-library` come in their own plan, chosen by the maintainer on 2026-12-25. Removing `vi.mock` from `timeline-processing.test.ts` is a design change.
- **Exception for markdown-it render rules (approved by the maintainer on 2026-12-25).**
  - The two findings in `src/timeline/markdown.ts` are the library's own callback contract, `(tokens, idx, options, env, self)`. They are not a long list this code chose.
  - The exception is one config object, `files: ['src/timeline/markdown.ts']`, `rules: { 'max-params': 'off' }`, with a one-line comment naming the markdown-it `RenderRule` signature. All other rules stay on for that file.
  - Rejected alternatives:
    - Rest parameters or destructuring tricks, which hide the same list from the counter. The `too-many-parameters` guide says not to.
    - Rewriting the link rule as a core token pass. That changes how rendering is built, to satisfy a counter.

- **Cap Playwright workers at ten (approved by the maintainer on 2026-12-25).** Splitting five specs into fifteen let Playwright use its default of half the cores, 16 workers on this 32-core machine, and the tests that load the real projection then miss their 5 s waits. `playwright.config.ts` now sets `workers` to half the cores, as by default, but at most ten, so a small CI runner keeps its previous count. Rejected: a longer timeout on that one wait, and leaving it unchanged.
- **Record the untested moved branches as follow-up work (approved by the maintainer on 2026-12-25).** Point mutations showed branches that no test exercised before this plan; they are listed under Lessons learned for a later plan. Only `GitHubRest.request` received new tests, because its branches were found before the decision.

## Risks

- **A refactor that changes behavior.** Controlled by the existing behavior tests, the identical test name lists and the identical data hash. `Timeline.vue` is covered by the 128 e2e runs. The riskiest change is `github-rest.ts` `request`, because of the retry and deadline handling. Keep its observable outcomes exactly: status codes, `retryAt`, `publicRetryAt` and the error types.
- **Weakened tests in a split.** Controlled by the name and count diff. Assertions move; they are not rewritten.
- **Helpers duplicated across split files.** `dup:sensor` in `verify` fails on them. Extract instead.
- **The hook blocks the executor's own edits.** Expected. While a file is still in the pending list, edits pass. Once it leaves, every edit must keep it green.

## Validation

**Executor obligations:**

- Recheck each expectation against its source, the reference config and the measurements above, separately from whether the checks pass.
- Record the command and the observed result for every acceptance item in Progress, including the P1 and P2 output and the name list and hash diffs.
- Delete all probes and the temporary list and hash files.
- Report any criterion left unverified.

**Measurement command,** to re-run at the end:

```
npx eslint . -f json -o "$CLAUDE_JOB_DIR/tmp/structural.json"; node -e 'const r=require(process.argv[1]);let n=0;for(const f of r)n+=f.messages.filter(m=>/^(max-|complexity)/.test(m.ruleId??"")).length;console.log(n)' "$CLAUDE_JOB_DIR/tmp/structural.json"
```

It must print `0`, because the pending files are off. To count what remains in the pending files, run ESLint once with a temporary config that drops the pending block, and delete it afterwards.

**Final validation.** Each of these must exit 0 or print as stated:

- `npm run verify` (lint, `dup:sensor`, typecheck, unit, `timeline:validate`, docs build, e2e)
- `npm run secret:sensor` prints `SENSOR gitleaks: PASS (0 findings)`
- The unit and e2e name lists equal the baselines, with 124 unit tests and 128 e2e runs
- `docs/public/data` hashes equal the baseline
- `git status --porcelain --untracked-files=all` shows no probe or temporary file
- `git diff --check`
- `git diff --exit-code origin/main -- timeline-data .github/workflows .jscpd.json scripts/guides scripts/sensor-guides.mjs scripts/eslint-sensor-formatter.mjs`

## Progress

- [x] Planning on 2026-12-25 at `0676f68`: measured the 88 structural findings with the calibrated thresholds through a temporary config (deleted), checked test discovery, test coverage of each in‑scope file, and the guide mapping in `scripts/sensor-guides.mjs`.
- [x] Maintainer approved this plan and the markdown-it `max-params` exception on 2026-12-25.
- [x] Milestone 1 on 2026-12-25 on branch `feat/structural-sensors`. Baseline: `npx vitest list` gave 124 tests in 12 files; `npx playwright test --list` gave `Total: 128 tests in 5 files`; `docs/public/data` hashed 25 files after `npm run timeline:prepare`. `eslint.config.js` now has the six rules, the `tests/**` relaxation, the markdown-it `max-params` exception and the pending list (four collector files plus the sixteen in-scope files). `npx eslint .` exit 0. P1: `npx eslint scripts/probe-long.ts` reported `max-lines-per-function` (49) and `max-statements` (47), exit 1; the hook printed `EDIT SENSORS: eslint FAIL · jscpd PASS · gitleaks PASS` with the `LONG-FUNCTION` guide, exit 2; probe deleted. P2: `synchronize.ts` prints `[0,{...}]`, `scripts/sensor-report.mjs` prints `[2,{"max":40,"skipBlankLines":true,"skipComments":true}]`.
- [x] Milestone 2 on 2026-12-25. The four unit files became 22 behavior files (`calendar-periods`, `activity-selection`, `snapshot-transactions`, `storage-migration`, `event-removal`, `history-window`, `source-evidence`, `context-detail-publication`, `context-repository-cards`, `context-file-integrity`, `context-backfill`, `context-synchronization`, `search-acquisition`, `event-normalization`, `events-feed-acquisition`, `rate-limits`, `daily-synchronization`, `historical-search`, `public-evidence-capture`, `legacy-recovery`, `legacy-search-recovery`, `provisional-identity`), the largest at 181 lines. Shared helpers moved to `tests/fixtures/temporary-roots.ts`, `context-store.ts`, `context-github-fakes.ts` and `public-activity.ts`; test bodies were moved, not edited. Removed the four files from the pending list. `npx eslint tests/behavior tests/fixtures` exit 0; `npm run dup:sensor` printed `SENSOR jscpd: PASS (0 findings)`; `npx vitest run` passed 124 tests in 30 files; the normalized `npx vitest list` diff against the baseline is empty (124 names).
- [x] Milestone 3 on 2026-12-25, with one open finding below. The five specs became 15 (`timeline-activity-filters`, `timeline-filter-search-reach`, `timeline-filter-keyboard-navigation`, `timeline-activity-group-focus`, `timeline-activity-links`, `timeline-activity-combined-filters`, `timeline-coverage`, `timeline-data-recovery`, `timeline-feed`, `timeline-feed-search`, `timeline-feed-concurrency`, `timeline-inline-context`, `timeline-inline-context-rows`, `timeline-navigation`, `timeline-filter-drafts`); shared data and helpers moved to `tests/e2e/support/` (`activity-filters.ts`, `filter-focus.ts`, `feed-rows.ts`, `inline-context-data.ts`), which the default `testMatch` does not collect. The complexity 28 test now takes its eleven locale-dependent locators from `filterControls(page, pt)` in `tests/e2e/support/filter-focus.ts`; its assertions are unchanged. `npx eslint .` exit 0; `npm run dup:sensor` PASS; `npx playwright test --list` reports `Total: 128 tests in 15 files` and the normalized diff is empty. `npx playwright test --workers=10` passed 128 of 128.
- Finding (pre-existing, made worse by the split): `keyboard focus stays visible across activity groups at the scroll boundary` loads the real projection and expects eleven rows within the default 5 s. On this 32-core machine the default is 16 workers; with 15 spec files all 16 are busy and the test failed in 3 of 4 and then 4 of 4 runs, while it passes alone and with `--workers=10`. On `main` at `0676f68` (10 busy workers) it also failed once in 128. The failure trace shows 4 s between the page load and the `manifest.json` request, so the cause is CPU contention during bootstrap, not changed behavior. Resolving it needs the maintainer's choice (cap Playwright workers or give that wait more time).
- [x] Milestone 4 on 2026-12-25. One file at a time, each removed from the pending list after `npx eslint`, `vue-tsc` and `npx vitest run` passed:
  - `src/timeline/events.ts`: `sameAction` decomposed into `conflictingResource`, `sameInstant`, `bothNameAParticipant` and `corroboratedByName`.
  - `scripts/timeline/evidence.ts`: `captures(source, identity, record, observation)` with the `Observation` parameter object; call sites in `import-history.ts` and `synchronize.ts` updated.
  - `src/timeline/reconcile.ts`: `indexNumericEvidence`, `ambiguityCheck`, `matchingCandidates`, `conflicting`, `mergedSourceRefs` and a `Ledger` class.
  - `scripts/timeline/adapters/github-rest.ts`: `request` split into `headers`, `lane`, `attempt`, `send`, `notePollInterval`, `accept`, `recoverFromFailure` and `waitForLimit`; response reading moved to the new `scripts/timeline/adapters/github-response.ts`. The redirect and transport failure branches had no test, so `tests/behavior/github-request-recovery.test.ts` adds two behavior tests; both pass on the original and the refactored code and both fail under point mutations.
  - `scripts/timeline/import-history.ts`: `verifyAccount`, `isSubject` and an `ArchiveImport` class.
  - `scripts/timeline/recover-legacy.ts`: `recoverLegacy(store, snapshot, client, request)` with the `LegacyRequest` object; `search` and `feed` now take only what varies and the caller in `synchronize.ts` binds `client` and `now`; the work is split into `nextDay` and a `LegacyRecovery` class.
  - `docs/components/Timeline.vue`: 345 to 149 counted lines; feed loading moved to `docs/components/timeline/use-feed.ts` (`FeedLoader`), the published window and staleness to `published-window.ts`, and the inline context provider to `context-provider.ts`.
  - Evidence: `npx eslint .` exit 0; the pending list names exactly the four collector files; the measurement command prints `0`; with the pending block dropped the four files report 57 findings (`synchronize.ts` 20, `normalize.ts` 17, `snapshot-store.ts` 11, `context.ts` 9), no more than the 59 measured; `npm run dup:sensor` PASS; `npx vitest run` 126 passed in 31 files, and the name diff against the baseline shows only the two added tests; `npx playwright test --workers=10` 128 passed with the name list unchanged; `docs/public/data` hashes equal the baseline (25 files).
- [x] Milestone 5 on 2026-12-25: `AGENTS.md` states that the pending list only shrinks and that adding a file needs the maintainer's approval.

- [x] Final validation on 2026-12-25, run after an unrelated heavy process on the machine finished: `npm run verify` exit 0 (`SENSOR jscpd: PASS (0 findings)`, 126 unit tests in 31 files, 128 e2e passed with 10 workers); `npm run secret:sensor` printed `SENSOR gitleaks: PASS (0 findings)`; the e2e name list equals the baseline (128); the unit name list equals the baseline plus the two tests in `github-request-recovery.test.ts` (126); `docs/public/data` hashes equal the baseline; `git status` shows no probe or temporary file; `git diff --check` clean; `git diff --exit-code origin/main -- timeline-data .github/workflows .jscpd.json scripts/guides scripts/sensor-guides.mjs scripts/eslint-sensor-formatter.mjs` exit 0. Not verified: e2e stability while another heavy process loads the machine (see Lessons learned).

## Lessons learned

- Splitting e2e specs raises Playwright's parallelism, because it distributes whole files. The two tests that load the real projection (`keyboard focus stays visible across activity groups at the scroll boundary` and `real projection has a compact accessible feed`) depend on page bootstrap time under the default 5 s expect timeout, so they fail when the machine is busy, including from other processes; a run on `main` failed once as well.
- Point mutations, one at a time with `npx vitest run`, found moved branches that no unit test exercises. They predate this plan. Follow-up plan candidates:
  - `recover-legacy.ts`: the stop on `retryAt` or `publicRetryAt`; the `unavailable` note for a resource without a path; the deferred feed when polling or the rate limit is pending; the record that does not match its events; the `unavailable` notes after an earlier failure; the completed pushes registered before the feed.
  - `events.ts` `sameAction`: conflicting resource keys; the same instant check; the shared participant check.
  - `reconcile.ts`: flagging the numeric twin of an ambiguous row; the unresolved named resource; more than one match; `preserveExisting`.
  - `import-history.ts`: the unavailable record that is not the subject; the declared month that becomes incomplete; the account identity check.
  - `published-window.ts` and `use-feed.ts`: the recent staleness rule and the unsupported version are covered only by e2e; an empty clipped period has no test.
