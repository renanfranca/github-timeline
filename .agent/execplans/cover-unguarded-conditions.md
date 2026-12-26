# Cover unguarded conditions and steady two end to end tests

## Purpose and success

The next refactors target the large collector files, starting with `scripts/timeline/synchronize.ts`. Today someone could break many conditions around that file, in legacy recovery, action identity, reconciliation, archive import and the published window, and every unit test would still pass. One end to end test also loads the real published data only because it needs a long list, so it depends on data volume and page load time.

After this plan:

- Each condition in the tables below has a unit test that fails when the condition is broken.
- The test `keyboard focus stays visible across activity groups at the scroll boundary` runs on fixed data, with its assertions unchanged.
- The test `real projection has a compact accessible feed` waits longer for its first row, and only there.
- No production file changes.

## Context and limits

Repository root: `/home/renanfranca/projects/github-timeline`. Before `npm`, run `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$HOME/.local/bin:$PATH"`. Vitest collects `tests/behavior/**/*.test.ts`. Playwright collects `tests/e2e/**/*.spec.ts` in two projects, `desktop` and `mobile`.

Measured at `213c89c` on 2026-12-25, in a temporary copy that has been deleted:

- Baseline: 126 unit tests in 31 files, and 128 e2e runs.
- Stryker 10 (mutation testing: it breaks the code in many small ways and checks whether a test notices) ran on `recover-legacy.ts`, `events.ts:80-190`, `reconcile.ts`, `import-history.ts` and `published-window.ts`. Of 1,187 valid mutants, 673 were killed, 418 survived and 96 were never executed. The run took 10 minutes with 14 processes.
- Prototype tests for the scenarios below passed on the unchanged code. Expected values in the tables are observed values, except L7 with `visibility: 'private'`, R2's mutation and W4's mutation, which were not run.

**Limits:**

- Change only `tests/` and this plan. If a scenario seems to need a production change, or the observed value differs from the table, stop and report it. Do not adjust production code or silently change the expectation.
- Keep every existing test name and assertion. Add tests; do not rewrite existing ones.
- Keep the worker cap in `playwright.config.ts`. Change no timeout except the one in milestone 5.
- Do not add Stryker to `package.json`, and do not commit its config or reports. Adopting it is rung 4 of the sensor ladder and gets its own plan.
- The sensors in `AGENTS.md` apply: files of at most 200 counted lines, no duplicated blocks, no suppressions. Put shared setup in `tests/fixtures/`.
- Add no new `vi.mock`, `vi.fn` or `vi.spyOn`. A later plan bans mocking libraries. The one exception is the scenario V1, which joins a file that already mocks its data access. `vi.useFakeTimers` is fine.

**These are characterization tests.** The behavior already exists, so a new test passes on arrival. Its "red" step is the mutation: apply the mutation from the table, see the new test fail for the expected reason, and restore the file. A test that does not fail under its mutation is not done.

## Milestones

### Milestone 1: legacy recovery

Source of the expectations: `scripts/timeline/recover-legacy.ts` at `213c89c`, whose logic was compared line by line with the version before the refactor (`git show 0676f68:scripts/timeline/recover-legacy.ts`).

Observe through `synchronize(store, client, 'recent', state, now, { enabled: 'true', from })`, as `tests/behavior/legacy-recovery.test.ts` does. Put the tests in new files, for example `legacy-recovery-limits.test.ts` and `legacy-resource-lookup.test.ts`, with a shared helper in `tests/fixtures/` that builds a store with missing legacy events through `legacySettled` and `migrateFromStorageVersion3`.

Shared conditions: `now` is `2026-12-20T12:00:00Z`; pass `now: () => now` to `GitHubRest` so its deadlines use the same clock; history starts at `2026-11-01`. "Status" means `manifest.legacySources[logicalHash(id)]`. "PR 8" is a `pr_opened` event sourced from `rest-search`. "Star 901" is a `star` event sourced from `gharchive` with id `901`; a star has no resource path.

| Id | Scenario | Expected result | Mutation that must fail it |
|---|---|---|---|
| L1 | PR 8 on 2026-11-30; Search answers 429 with `retry-after: 3600` | `failed` true; no request under `/repos/`; status `missing` | in `run`, drop `this.client.retryAt > now \|\|` |
| L2 | Star 901 on 2026-11-05, outside the 30 day feed window | `failed` false; no requests; status `unavailable` | in `groupResources`, never write the note |
| L3 | Star 901 and PR 8 on 2026-11-05; Search answers 503; the PR detail succeeds | `failed` true; star `missing`; PR `recovered` | in `groupResources`, drop `!this.failed &&` |
| L4 | Star 901 on 2026-11-30; state has `poll.nextPollAt` one second after `now` | `failed` false; no requests; status `missing`; `manifest.legacyRecovery` undefined | in `feedPaused`, drop `this.poll?.nextPollAt` |
| L5 | Star 901 and PR 8 on 2026-11-30; Search answers 429 with `retry-after: 3600` | no `/events/public` request; `legacyRecovery.pending` holds only `rest-search` for 2026-11-30 | in `feedPaused`, drop `this.client.retryAt > now` |
| L6 | PR 8; its detail answers with `number: 99` | `failed` false; status `unavailable`; no stored sources | in `observeResource`, drop the `matches` check |
| L7 | PR 8; its detail answers with `private: true`, and again with `visibility: 'private'` and `visibility: 'internal'` | same as L6 for each | drop each of the three conditions, one at a time |
| L8 | PRs 8 and 9; the first detail requested answers 503 and the other 404 | `failed` true; both `missing` | in `recoverResource`, drop `if (!this.failed)` |
| L9 | Star 901 on 2026-11-30; a stored original `PushEvent` 902 that is not retryable; the feed returns that push | no `/compare/` request | in `consultFeed`, do not add to `completedPushes` |
| L10 | Same as L9, with the stored push marked `retryable: true` | exactly one `/compare/` request | in `consultFeed`, drop `&& !capture.retryable` |
| L11 | A `commit` event without its original; the detail has the same `sha` and, in turn, the same author id and another author id | `recovered`; then `unavailable` | in `matches`, drop the author comparison |
| L12 | An `issue_comment` with id 55 on 2026-11-05; the detail answers with id 55, then 56 | `recovered`; then `unavailable` | in `matches`, return `true` for `id` resources |
| L13 | PRs 1 to 13; every detail answers 503; synchronize twice, one hour apart | the first run tries 12; the second starts with the one left out | in `missingEvents`, drop the sort by attempt |
| L14 | PR 8 in repository 42 and PR 8 in repository 43; only the first has a detail, the other answers 404 | the first `recovered`, the second `unavailable` | in `groupResources`, drop both repository comparisons |
| L15 | PR 8 opened on 2026-11-30 and merged on 2026-12-02 | one detail request; each stored source holds only the event of its own day | in `observeResource`, associate every event with every day |

L7 protects the rule that private content is never stored. For L9 and L10, give the push `before` and `head` hashes and no `commits`, store it with `store.update({ captures: [...] })`, and answer the comparison with `{ status: 'ahead', total_commits: 0, commits: [] }`.

### Milestone 2: action identity and reconciliation

Sources: `src/timeline/events.ts` (`sameAction`) and `src/timeline/reconcile.ts`.

Test `sameAction` directly in a new file such as `tests/behavior/action-identity.test.ts`. It is an exported domain function, and three callers rely on it: `reconcile.ts`, `known-events.ts` and `snapshot-store.ts`. Its identities may lack participants, while `eventSchema` requires them, so `reconcile` alone cannot reach A2 and A3. Build identities with `actionIdentity(opening(...))`. "Idless" means the repository has a name and no id.

| Id | Scenario | Expected result | Mutation that must fail it |
|---|---|---|---|
| A1 | Two identities share official id `100` but have resource keys `7` and `8` | `false`; the same identity twice gives `true` | drop `conflictingResource` |
| A2 | Numeric and idless identities for the same named resource and instant, neither naming a participant; then one naming only the author and the other only the actor | `false` for both; `true` with participants present | drop `bothNameAParticipant` |
| A3 | Same pair, with a different `actorId`; then a different `authorId` | `false` for both | drop `participantsAgree` |
| A4 | `sameOfficial` with reference id `7`: both from `gharchive`; one from `rest-search`; and both with id `x7` | `true`, `false`, `false` | in `officialIds`, drop the source check, then the numeric check |

Add the rest to `tests/behavior/event-reconciliation.test.ts`:

| Id | Scenario | Expected result | Mutation that must fail it |
|---|---|---|---|
| R1 | Previous numeric PR 7; incoming idless PR 7 with a different timestamp | events hold only the previous one; conflicts hold the incoming logical id | drop `sameInstant`; separately, drop `unresolved` in `conflicting` |
| R2 | Same pair, same instant written as `2026-11-30T12:09:08.000Z` | no conflicts; one event | compare timestamps as text |
| R3 | Previous idless PR 7 from `rest-search`; incoming twins in repositories 42 (`rest-events`) and 43 (`gharchive`) | `conflictSources` is exactly those three sources | drop the first `ledger.flag(event)` in `reconcile` |
| R4 | Previous releases `200` and `201`; incoming release that cites both official ids | both kept; the incoming id is a conflict | drop `existing.length > 1` |
| R5 | Previous PR 7 from `gharchive`; incoming from `rest-search` with a new subject | the old subject with `preserveExisting`, the new one without it | drop `preserveExisting` in `record` |
| R6 | Previous PR 7 from `rest-search`; incoming from `gharchive` with a new subject, without `preserveExisting` | the old subject stays | drop the `authority` comparison |
| R7 | Previous and incoming idless PR 7 with different timestamps | the logical id is a conflict | drop the last condition of `conflicting` |
| R8 | PR 7 from `rest-events` and from `gharchive` with a new subject, in both orders, without `preserveExisting` | the `rest-events` subject wins in both | in `authority`, give both sources the same rank |

### Milestone 3: archive import and published window

Add to `tests/behavior/historical-import.test.ts`, or to a new file if it would pass 200 counted lines. Source: `scripts/timeline/import-history.ts`. Observe through `importHistory`.

| Id | Scenario | Expected result | Mutation that must fail it |
|---|---|---|---|
| I1 | New store; declared month 2026-11; one valid star and one truncated line | `partial`; reasons exactly `archive-declared-incomplete`, `archive-invalid-record`; no `settled.gharchive` | in `coverage`, never enter the declared and failed branch |
| I2 | Declared month; a subject's `PullRequestEvent` `opened` whose pull request has another author | `failed` true; `excluded` 1; reasons exactly `archive-declared-incomplete`, `archive-invalid-or-failed-record`; no `settled.gharchive` | in `reject`, drop `&& !outcome.relevant` from the `if` |
| I3 | The account detail differs in `id`, in `login`, and in `created_at`, one at a time | rejects with `GitHub account identity mismatch`; the store has no events | drop each of the three comparisons, one at a time |
| I4 | Declared month; one valid star | one stored source, with identity `100`, day 2026-11-01 and the complete original record | in `process`, do not call `capture` |
| I5 | Declared month; a subject's star with `public: false`; then with `repo.private: true`; then with `repo.visibility: 'internal'` | `excluded` 1; no events; no stored sources; the account is the only request; reasons exactly `archive-declared-full`, `unverified-resource` | in `isSubject`, drop `!explicitlyPrivate(raw)` |
| I6 | Declared month with a star at 2026-12-01T02:59:59Z, the last local second, then at 03:00:00Z; no declared month with a star from 2014-12-31 | accepted; then `failed` and nothing accepted; then `failed` and nothing accepted | in `observe`, drop each bound, one at a time |

I5 protects the rule that private content is never stored. If its mutation survives because `normalizeEvent` also refuses the record, the difference to assert is that nothing is stored as a source.

Add a new file such as `tests/behavior/published-window.test.ts`. Source: `docs/components/timeline/published-window.ts`. Call `usePublishedWindow` with plain refs, `parseSelection` for the query, and the clock fixed at `2026-12-20T12:00:00Z`, when the latest eligible day is 2026-12-19.

| Id | Scenario | Expected result | Mutation that must fail it |
|---|---|---|---|
| W1 | `recentThrough` 2026-12-18, 2026-12-19 and `null`, no period | stale `true`, `false`, `true` | treat `null` as fresh; make `recentlyStale` return `false` |
| W2 | `recentThrough` 2026-12-10 with `date` 2026-12-18, 2026-12-17 and 2026-12-20 | stale `true`, `false`, `false` | ignore the period |
| W3 | No `recentThrough`, no period; `lastUpdated` 2026-12-19T11:59:59Z, 2026-12-19T12:00:00Z and `null` | stale `true`, `false`, `false` | return `false` when `recentThrough` is undefined |
| W4 | No `recentThrough`; `lastUpdated` 2026-12-10T12:00:00Z; `month` 2026-10 and 2026-12 | stale `false`, `true` | ignore the period bounds |
| W5 | Window 2026-12-10 to 2026-12-19; `date` 2026-12-01 | no visible period, no available months, empty coverage state, `hiddenEarlier` true | in `clipToWindow`, return the period even when it is empty |
| W6 | Window 2026-12-10 to 2026-12-18; no period, then `date` 2026-12-10, 12-09, 12-18, 12-19 and 12-20. Read `hiddenEarlier`, `notYetEligible`, `awaitingCollection` | `true,false,true`; `false,false,false`; `true,false,false`; `false,false,false`; `false,false,true`; `false,true,true` | swap each `>` or `<` for its inclusive form |
| W7 | December consulted from 2026-12-10 to 2026-12-15; that interval, then one day wider on each side, then `month` 2026-10, then the exact interval with one manifest gap | coverage `consulted`, `partial`, `partial`, `unimported`, `consulted`; `incomplete` is `false` only for the first | drop the gaps check; pass the whole month to `coverageForMonth` |

Add V1 to `tests/behavior/timeline-processing.test.ts`: `getManifest` rejects with `UnsupportedVersionError`. The page shows `This page does not support the published data version. Reload the page later.`, does not show `Could not load all requested data.`, and requests no month. Mutation: in `use-feed.ts`, treat that error as a common failure.

### Milestone 4: fixed data for the focus test

In `tests/e2e/timeline-activity-group-focus.spec.ts`, before `page.goto`, call `fixtureData(page, undefined, { '2026-12': monthRows('2026-12', 30) })`. Both helpers exist, in `tests/fixtures/browser-data.ts` and `tests/e2e/support/feed-rows.ts`. Thirty rows are one feed batch, and the test needs an eleventh row far enough down to scroll the form away. Change nothing else in the file.

`real projection has a compact accessible feed` and `direct locale routes use the native navigation and correct language` stay on the real data on purpose. They check the page as published.

Acceptance: the four runs of the focus test pass, and the test requests no real month. Show the second point by recording that `git diff` adds only the two imports and the fixture call: `fixtureData` intercepts every request under `/data/`.

### Milestone 5: a longer first wait for the real projection test

In `tests/e2e/timeline-navigation.spec.ts`, in `real projection has a compact accessible feed`, change only the first `await expect(firstActivity).toBeVisible()` to use `{ timeout: 15_000 }`. The maintainer approved a longer wait on 2026-12-25. With 16 workers, this was the line that failed both times the test was seen failing with its error captured: the row had not appeared after 5 s. The test checks layout, not speed. Playwright's 30 s limit for the whole test stays.

Acceptance: `git diff` shows that one line in the file, and the test passes in both locales and both projects.

### Milestone 6: confirm with Stryker

After milestones 1 to 3, run Stryker in a temporary copy outside the repository. Never install it in the repository.

1. Copy the working tree with `git archive` plus the new tests, run `git init`, `npm ci`, then `npm i -D @stryker-mutator/core@^10.0.0 @stryker-mutator/vitest-runner@^10.0.0`. Do not symlink `node_modules`, since the install would write through the link.
2. Use this `stryker.config.json`, then `npx stryker run`. Expect ten minutes or more, so run it in the background with a log.

```json
{
  "testRunner": "vitest",
  "plugins": ["@stryker-mutator/vitest-runner"],
  "reporters": ["json", "progress-append-only", "clear-text"],
  "coverageAnalysis": "perTest",
  "concurrency": 14,
  "ignorePatterns": ["timeline-data", "docs/public/data", "docs/.vitepress/dist"],
  "mutate": [
    "scripts/timeline/recover-legacy.ts",
    "src/timeline/events.ts:80-190",
    "src/timeline/reconcile.ts",
    "scripts/timeline/import-history.ts",
    "docs/components/timeline/published-window.ts"
  ]
}
```

3. Read the survivors from `reports/mutation/mutation.json`, with status `Survived` or `NoCoverage`, and group them by source line.
4. For each line where a condition still survives (mutators `ConditionalExpression`, `LogicalOperator`, `EqualityOperator` and `BooleanLiteral`), do one of two things. If a visible outcome changes, add a test. Otherwise, record the line and a one-sentence reason, for example "redundant with X" or "only the wording changes". Survivors of the other mutators need no record.

Acceptance: Progress holds the new totals beside the baseline above, and the list of remaining lines with their reasons. There is no target score: a score rewards tests for wording and harmless duplicates.

## Conditions that need no test

Do not write tests for these three. No public path shows a difference when they are removed:

- `recover-legacy.ts` `run`, the `publicRetryAt` half: `GitHubRest.request` already refuses an anonymous request before sending it while that deadline is in the future, and the result is the same failure.
- `recover-legacy.ts` `feedPaused`, the `pollUntil` half: `acquireEvents` already carries the same deadline into `poll.nextPollAt`.
- `import-history.ts` `reject`, the branch for an unavailable record that is not the subject: before a record is known to be relevant, only ordinary errors are thrown, so the branch never runs. Removing it is a production change for another plan.

## Decisions

- **Tests only, before `synchronize.ts` is refactored.** The maintainer asked for this order on 2026-12-25.
- **The worker cap stays.** Fixed data was expected to make it unnecessary, and the measurement says otherwise. With 16 workers on a machine that was already busy, the focus test failed in all 8 runs on real data and passed in all 12 on fixed data. Other tests that already use fixed data still failed, between 3 and 8 per full suite. The cap addresses CPU contention in general, not just this test.
- **`real projection` gets a longer first wait.** Approved by the maintainer on 2026-12-25, in addition to the cap. It must keep the real data, so fixed data is not an option there.
- **Stryker as evidence, not as a new sensor.** The maintainer asked why it was not used. The first list came from mutations chosen by hand, and Stryker found behavior that list missed, such as the filter for private archive records. It runs in a temporary copy here; installing it needs its own time limits and hook decisions.

## Risks

- **Tests that repeat the code instead of the behavior.** Each expectation is a visible outcome: status, requests made, stored sources, conflicts or page text.
- **A mutation left in a production file.** The final check that `src`, `scripts` and `docs` are unchanged catches it.
- **The edit hook blocking a mutation.** The Claude Code hook lints each edited file, so a mutation may leave an unused name and be reported. Apply mutations in a temporary copy outside the repository (`git archive HEAD | tar -x -C <dir>` with a symlink to `node_modules`), overlaying the new tests. The same copy serves Stryker if it has its own `node_modules`.
- **`real projection` failing under load.** If `npm run verify` fails only there, run that spec alone, record both results, and run `npm run verify` again. The plan is complete only with a full run that exits 0.

## Validation

Executor obligations:

- Before editing, save the sorted unit and e2e test names (`npx vitest list` and `npx playwright test --list`, without file paths) outside the repository.
- Recheck each expected value against the cited source, separately from whether the test passes.
- Delete the temporary copy at the end.
- Record, for every id in the tables, the test name, the mutation applied and the observed failure. Report any id left unverified.

Final validation, where each item must exit 0 or print as stated:

- `npm run verify`
- `npm run secret:sensor` prints `SENSOR gitleaks: PASS (0 findings)`
- Every baseline unit test name is still present, and the e2e name list is identical, with 128 runs
- `git diff --exit-code origin/main -- src scripts docs timeline-data .github playwright.config.ts eslint.config.js .jscpd.json package.json`
- `git status --porcelain --untracked-files=all` shows only files under `tests/` and this plan
- `git diff --check`

## Progress

- [x] Planning on 2026-12-25 at `213c89c`: ran Stryker on the five logic files, prototyped the scenarios and the fixed-data focus test in temporary copies, compared e2e runs with 16 and 10 workers, and located the failing wait of the real projection test.
- [x] Maintainer approved this plan on 2026-12-25.
- [x] Branch `test/cover-unguarded-conditions` created on 2026-12-25 from `origin/main` at `2be96b3`, one data commit after `213c89c` that changes only `timeline-data/manifest.json`. Baseline names saved outside the repository: 126 unit tests, 128 e2e runs.
- [x] Milestone 1 on 2026-12-25. Shared setup in `tests/fixtures/legacy-store.ts`; tests in `tests/behavior/legacy-recovery-limits.test.ts` (L1 to L5, L8 to L10, L13) and `tests/behavior/legacy-resource-lookup.test.ts` (L6, L7, L11, L12, L14, L15). All 19 tests pass on the unchanged code. Each mutation from the table, applied in a temporary copy, failed its test:
  - L1 `stops looking up legacy resources once Search imposes a rate limit`: requests went to `/repos/example/project`.
  - L2 `marks a star outside the Events retention window as unavailable without any request`: status `missing` instead of `unavailable`.
  - L3 `keeps a star missing when Search fails on its day while still recovering a resource of that day`: star `unavailable` instead of `missing`.
  - L4 `defers the Events feed while its poll interval is pending`: `failed` became true after the feed was consulted.
  - L5 `defers the Events feed while the authenticated rate limit is pending and keeps the Search day pending`: `rest-events` also became pending.
  - L6 `withholds a legacy resource whose detail has another number`: `recovered`.
  - L7 the same test with `a private flag`, `private visibility` and `internal visibility`: each of the three mutations made its case `recovered`.
  - L8 `keeps a confirmed unavailable resource missing after a transient failure in the same run`: `['missing', 'unavailable']`.
  - L9 and L10 `compares a push from the feed again only when its stored original is retryable (retryable=false|true)`: one comparison instead of none, then none instead of one.
  - L11 `recovers a legacy commit only when its detail has the same author (author 99)`: `recovered`.
  - L12 `recovers a legacy comment only when its detail has the same id (id 56)`: `recovered`.
  - L13 `looks up at most twelve legacy resources per run and starts the next run with the least recently attempted`: the second run started with `pulls/1` instead of `pulls/9`.
  - L14 `looks up resources with the same path separately in each repository`: the PR in repository 43 became `recovered`.
  - L15 `associates one resource lookup with the legacy actions of each day separately`: each day held both events.
- [x] Milestone 2 on 2026-12-25. A1 to A4 in `tests/behavior/action-identity.test.ts`; R1 to R8 appended to `tests/behavior/event-reconciliation.test.ts`. Mutation results:
  - A1 `never treats actions on different resources as the same, even when they share an official id`, A2 `joins a named resource with a numeric one only when both name the same kind of participant`, A3 `keeps a named resource apart from a numeric one when their participants disagree`: each returned `true` instead of `false`.
  - A4 `recognizes the same official action only from numeric ids outside Search`: both mutations of `officialIds` returned `true` instead of `false`.
  - R1 `reports a named action as a conflict when its instant differs from the known numeric action`: without `sameInstant` the events merged; without `unresolved` both events were kept.
  - R2 `compares action instants by time rather than by their written form`: a conflict appeared. This mutation was not run during planning and is now verified.
  - R3 `flags every source involved when a named action matches actions in two numeric repositories`: only `rest-search` was flagged.
  - R4 `reports an action that cites the official ids of two known actions as a conflict`: no conflict.
  - R5 `keeps the previous subject only when asked to preserve existing facts`, R6 `keeps a Search subject when a less authoritative archive record arrives`, R8 `prefers the Events subject over the archive subject in either arrival order`: the wrong subject won.
  - R7 `reports two named actions with different instants as a conflict`: no conflict.
- [x] Milestone 3 on 2026-12-25. `tests/behavior/historical-import.test.ts` already had 137 counted lines, so I1 to I6 went to the new `tests/behavior/archive-import-limits.test.ts`, with shared setup in `tests/fixtures/archive-import.ts`; W1 to W7 are in the new `tests/behavior/published-window.test.ts`; V1 was appended to `tests/behavior/timeline-processing.test.ts` and uses its existing `getManifest` mock. Mutation results:
  - I1 `declares a month incomplete when the archive holds a truncated line`: reasons became `archive-declared-full`, `archive-invalid-record`.
  - I2 `fails a declared month when an action of the subject cannot be verified`: `failed` became false.
  - I3 `refuses to import when the account has another id|login|creation date`: each of the three mutations let the import resolve.
  - I4 `keeps the complete original record of an imported action`: no stored source.
  - I5 `never stores an archived action from a non public record|a private repository|an internal repository`: `normalizeEvent` also refuses the record, so no event appears, but the record was stored as a source in all three cases. That is the difference the test asserts.
  - I6 `accepts an archived action only within its period: …`: without the 2015 bound the 2014 star was accepted; without the upper declared bound the 03:00:00Z star was accepted. Without the lower declared bound, the existing test `excludes conflicting identity and out-of-period records, supports corroborated missing IDs and records an empty consulted month` failed (`event:102` was accepted), so the table's three cases needed no new one for that bound.
  - W1 `marks the published data stale until it reaches the latest eligible day`: `null` read as fresh; with `recentlyStale` returning false, every value became false.
  - W2 `marks the published data stale only for a selected period that reaches the recent days`: `[true, true, true]`.
  - W3 `falls back to the last update when recent collection is not recorded`: `[false, false, false]`.
  - W4 `falls back to the last update only for a selected period that reaches the recent days`: `[true, true]`.
  - W5 `shows nothing for a selected period entirely before the published window`: a reversed visible period appeared.
  - W6 `explains which part of the selection lies outside the published window`: each of the three inclusive swaps changed a row. A fourth comparison in `awaitingCollection`, `window.through < eligibleDay(...)`, survived its inclusive swap because every case uses a window that ends before the eligible day; it is handled in milestone 6.
  - W7 `reports coverage for the visible part of each month and any manifest gap as incomplete`: without the gaps check the gap case read complete; with the whole month passed, the exact interval read `partial`.
  - V1 `asks for a later reload instead of a retry when the published data version is unsupported`: the reload message disappeared.
- [x] Milestone 4 on 2026-12-25. `git diff tests/e2e/timeline-activity-group-focus.spec.ts` adds only the imports of `fixtureData` and `monthRows` and the call `fixtureData(page, undefined, { '2026-12': monthRows('2026-12', 30) })` before `page.goto`. `fixtureData` routes every request under `**/github-timeline/data/**`, so the test requests no real month. The four runs (two locales, two projects) passed.
- [x] Milestone 5 on 2026-12-25. `git diff tests/e2e/timeline-navigation.spec.ts` changes one line, the first `await expect(firstActivity).toBeVisible({ timeout: 15_000 })`. The test passed in both locales and both projects, in the same run as milestone 4 (8 passed).
- [x] Milestone 6 on 2026-12-25, in a temporary copy with its own `node_modules` and the configuration above, run twice.
  - First run, with milestones 1 to 3: 1,192 valid mutants; 908 killed, 63 timed out, 205 survived, 16 not covered (baseline: 1,187 valid; 673 killed, 418 survived, 96 not covered; the baseline did not record timeouts). 63 source lines kept a surviving condition.
  - Tests added for the lines where a visible outcome changed: `tests/behavior/legacy-recovery-scope.test.ts` (new), `tests/behavior/archive-import-records.test.ts` (new), `tests/behavior/reconciliation-conflicts.test.ts` (new), plus new tests appended to `legacy-resource-lookup.test.ts`, `action-identity.test.ts` and `published-window.test.ts`. To share the push helpers, `tests/fixtures/legacy-store.ts` now holds them and its `recoverLegacy` takes `{ state, now, from }`; `tests/fixtures/archive-import.ts` accepts resource `details`.
  - Second run: 1,194 valid mutants; 1,008 killed, 60 timed out, 121 survived, 5 not covered. Unit tests: 126 at baseline, 222 now.
  - Remaining lines with a surviving condition mutant, and why no test was added:
    - `published-window.ts:12`: `clipToWindow` already returns undefined when a bound is missing, because comparisons with undefined are false.
    - `published-window.ts:16`, `:17`, `:59` (inclusive swaps only): when the two days are equal both branches return the same day.
    - `published-window.ts:38`: without the guard, `Date.parse(null)` is `NaN` and the comparison is false, the same result.
    - `published-window.ts:42` (inclusive swaps), `recover-legacy.ts:45` (inclusive swap), `:79` and `:108` (inclusive swaps of `retryAt`, `pollUntil` and `nextPollAt`): they differ only when a deadline or bound falls on the exact current millisecond.
    - `import-history.ts:44` (`retryable: false`): every path that stores a capture sets `retryable` first.
    - `import-history.ts:86` (`true` and `confirmedUnavailable(error)`): a capture is stored only for a relevant record, where the value is already true.
    - `import-history.ts:87` and `recover-legacy.ts:79` (`publicRetryAt` half): listed under "Conditions that need no test".
    - `recover-legacy.ts:16` and `:17`: only numbered resources reach that line; every other resource with a path has a `sha` or an `id`, and resources without a path are never looked up.
    - `recover-legacy.ts:96` (`true`): Search reference ids are never numeric (`pr_opened:8`, `commit:<sha>`), so the numeric check alone gives the same answer.
    - `recover-legacy.ts:118` (`type === 'PushEvent'`): GitHub event ids are unique, so a capture of another type never has a push's identity.
    - `recover-legacy.ts:194`: the final update passes no events, and `store.update` reconciles only the events it receives, so it reports no conflicts.
    - `recover-legacy.ts:131`: Search and the feed receive the stored events as known and do not emit them again, so `preserveExisting` has nothing to keep; a conflicting result is reported either way (`fails when a Search result conflicts with a stored legacy action`).
    - `events.ts:129` (`sameNamedResource` clauses): its callers reach it only after type and resource key are already equal (`sameAction`), or with candidates indexed by those same keys (`reconcile`, where a candidate matched by official id makes `existing` non-empty first).
    - `events.ts:143`: `Date.parse(undefined)` is `NaN`, which the finiteness check already rejects.
    - `reconcile.ts:50` (`old.repository.id === undefined` → false): an unassigned action reaches that line only as a stored action, and another stored named copy would share its logical id, which the store forbids. `old.id === key` → false: the only case that reaches it is R7, where `unresolved` reports the same conflict.
    - `reconcile.ts:58` sub-conditions: a candidate that is matched but fails `sameAction` is reachable only through a logical id shared by two named actions (R7), where every variant still reports the conflict; two numeric actions are already separated by `numericConflict` or `resourceConflicts`.
    - `reconcile.ts:119`: an incoming named action whose candidate is ambiguous is itself ambiguous, so it is skipped before `related` is used.
    - `recover-legacy.ts:129` (`complete` with `||`): recovery consults one complete day and passes no narrower bounds, so `Outcomes.finish` leaves the day unsettled exactly when it reports a failure. Both halves of `complete` always agree. (Corrected by the review on 2026-12-25; it was listed as left open.)
  - Lines left open, where a visible outcome probably changes but no test was written:
    - `recover-legacy.ts:50` to `:52` (`pendingDay` clipping and the Events retention check): a pending day decides the next day only when no missing event remains, so reaching these branches needs a pending range that outlives its events across several runs, for example a reversed range that starves a later pending range, or a pending feed day that ages past 30 days. The case where the history start moves past a pending day is covered (`leaves a pending rest-search|rest-events day alone once the history start moves past it`).
    - `recover-legacy.ts:133` and `:192` (`successful`): they only move `manifest.lastUpdated`, and other updates in the same run also move it, so a test would need a controlled store clock.
    - `import-history.ts:129` (`preserveExisting: true`): it differs only when the archive restates an action first stored from the archive with different facts. R5 covers the rule in `reconcile`; the replay through `importHistory` was not attempted.
    - `recover-legacy.ts:150` (repository name in `groupResources`): it differs only for one resource stored under two names of the same repository id. In that case the groups share the key `id + path` and one of them waits for the next run. The review on 2026-12-25 simulated four consecutive runs, with the resource available and with it gone: the first run settled one action, the second settled the other, and nothing was lost. It is a delay of one run, not a loss, and it is not tested here.
- [x] Final validation on 2026-12-25. A first `npm run verify` stopped at `typecheck` on a union type in `tests/fixtures/legacy-store.ts` (Vitest does not typecheck); after the fix it exited 0: 222 unit tests and 128 e2e runs passed. `npm run secret:sensor` printed `SENSOR gitleaks: PASS (0 findings)`. Every baseline unit test name is present, and the e2e name list is identical with 128 runs. `git diff --exit-code origin/main -- src scripts docs timeline-data .github playwright.config.ts eslint.config.js .jscpd.json package.json` exited 0, `git diff --check` passed, and `git status` shows only `tests/` and this plan. The temporary mutation and Stryker copies were deleted.
