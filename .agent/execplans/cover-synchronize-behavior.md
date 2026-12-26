# Cover observable synchronization behavior before refactoring synchronize.ts

## Purpose and success

The next structural refactor in `eslint.config.js`'s shrinking pending list targets `scripts/timeline/synchronize.ts` (363 lines, 20 structural ESLint findings at `1284002`). Before changing production code, this plan closes the remaining behavioral coverage gaps around `synchronize`, `acquireSearch`, and `acquireEvents` so a refactor cannot silently break privacy boundaries, manual period bounds, Search/Events pagination and error isolation, historical backfill gating, `manifest.lastUpdated` semantics, context repository scoping, or return contracts.

After this plan is complete:

- Every behavioral scenario in Milestones 1 through 5 has an automated Vitest test under `tests/behavior/` exercising only public exports (`synchronize`, `acquireSearch`, `acquireEvents`) with fake `GitHubRest` transport and temporary `SnapshotStore` directories.
- Each milestone's scenarios are proven to catch a corresponding fault via targeted mutation in an isolated temporary copy outside the repository (deleted afterward).
- No other production, configuration, or data file changes beyond the maintainer-approved bugfix `b8d15e2` in `scripts/timeline/synchronize.ts` (`src/`, `docs/`, `timeline-data/`, `.github/`, config files, and all other `scripts/` files stay identical to `main`).
- All repository sensors pass (`npm run verify` and `npm run secret:sensor`), with zero new mocks (`vi.mock`, `vi.fn`, `vi.spyOn`), zero `jscpd` duplication findings, and every new or updated test/fixture file within ESLint's 200 counted-line limit.
- A final Stryker 10 confirmation pass on `scripts/timeline/synchronize.ts` in an isolated temporary copy (deleted afterward) measures the mutation-score improvement and records the remaining justified survivors in `Progress`.

## Context and limits

- **Repository root:** `/home/renanfranca/projects/github-timeline`
- **Starting state observed during planning:** branch `main` at `1284002`, clean worktree, `.agent/execplans/` not ignored by Git.
- **Shell environment:** before running `npm`, `npx`, or `gitleaks`, prepend `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$HOME/.local/bin:$PATH"`.
- **Observed baseline at `1284002`:**
  - `npx vitest run --reporter=dot`: 33 test files, 183 unit tests passed.
  - Stryker 10 baseline in an isolated temporary copy mutating only `scripts/timeline/synchronize.ts`: 706 valid mutants — 465 killed, 44 timeout, 166 survived, 31 no coverage, 0 errors (72.10% total / 75.41% covered).
- **Primary source contracts cited by this plan:**
  - `scripts/timeline/synchronize.ts` (public exports `synchronize`, `acquireSearch`, `acquireEvents`)
  - `scripts/timeline/normalize.ts` (`normalizeSearch`, `normalizeEvent`, `comparePushCommits`)
  - `scripts/timeline/adapters/snapshot-store.ts` (`preserveExisting` at L278, `successful`/`lastUpdated` at L372, `recentThrough` at L346)
  - `scripts/timeline/adapters/github-rest.ts` (`retryAt` enforcement at L102)
  - `scripts/timeline/visibility.ts` (`explicitlyPrivate`, `confirmedUnavailable`, `WithheldResource`)
  - `scripts/timeline/analysis-export.ts` (`dateUnknown` exclusion at L77)
  - `scripts/timeline/cli.ts` (`archiveManual` consumer at L63)
  - `src/timeline/reconcile.ts` (`preserveExisting` precedence at L88)
  - `src/timeline/calendar.ts` (`utcBounds`, `eligibleDay`, `America/Sao_Paulo` UTC-3)

**Hard limits:**

- Change only files under `tests/` and this plan file (except the maintainer-approved bugfix `b8d15e2` in `scripts/timeline/synchronize.ts`, recorded in Decision 4). Do not edit any other production code, configuration, or data file. If a scenario reveals a genuine production bug, stop and report it rather than silently altering production code.
- Keep every existing unit test name and assertion intact.
- Add no `vi.mock`, `vi.fn`, or `vi.spyOn` calls. Use `GitHubRest` with a fake `transport` (and `sleep: async () => {}`) and `SnapshotStore` in temporary directories via `tests/fixtures/temporary-roots.ts`.
- Assert only observable outputs and side effects (events, coverage status/reasons, settled ranges, `manifest.lastUpdated`, `manifest.recentThrough`, returned `state`/`archiveManual`/`context`, saved/omitted `sources`, HTTP requests made or avoided, rejection). Do not assert internal error message strings or internal helper details.
- Keep every file under `tests/` within `eslint.config.js` limits (`max-lines: 200` counted lines, `complexity: 20`, `max-params: 4`, `max-depth: 4`) and free of `jscpd` clones (`minTokens: 70`, `minLines: 5`).
- Do not write tests for non-behavioral or unreachable branches: internal error message strings, `'unresolved'` fallback keys, `kind: 'interval' | 'date'` labels, regex tweaks, reason sorting, adjacent-range coalescing, `pendingRepositories ?? []`, or `scripts/timeline/synchronize.ts:153-155` (confirmed unreachable because `normalizeSearch` in `scripts/timeline/normalize.ts:36-77` only returns `undefined` via `known.excluded(...)`, which sets `known.suppressed = true`; deferred to the refactor PR).

**Executor obligations before delivery:**

- Recheck each scenario's expected outcome against the cited source contract separately from checking whether the test's assertions distinguish the expected outcome from a plausible fault.
- Execute every milestone's targeted mutation check in a temporary copy outside the repository (and delete the copy afterward), recording the observed failing test and failure reason in `Progress`.
- Record observed command outputs and final Stryker results in `Progress`. Do not report any criterion with an unresolved gap as satisfied.

## Decisions

1. **Tests-only PR before refactoring `scripts/timeline/synchronize.ts`**
   - *Selected:* Land behavioral tests in a dedicated PR with zero production edits, then refactor `synchronize.ts` off `eslint.config.js`'s pending list in a follow-up PR (matching the PR #13 workflow).
   - *Alternatives:* Combine new tests and refactoring in one PR.
   - *Rationale & consequence:* Guarantees every new test already passes on unchanged behavior and proves its red step through mutation before structural edits begin.

2. **Public behavioral contract only (no implementation-detail or dead-branch tests)**
   - *Selected:* Test exclusively through `synchronize`, `acquireSearch`, and `acquireEvents` with fake `GitHubRest` transport and temporary `SnapshotStore`, excluding internal literals and unreachable defensive code (`synchronize.ts:153-155`).
   - *Rationale & consequence:* Keeps tests resilient across the upcoming refactor of `synchronize.ts` and aligned with the future `no-mocking-library` sensor.

3. **Stryker 10 confirmation in an isolated temporary copy**
   - *Selected:* Run Stryker 10 against `scripts/timeline/synchronize.ts` in a temporary directory outside the repository (with its own `npm ci` and Stryker install) at the end of execution, then delete the temporary copy.
   - *Rationale & consequence:* Provides objective mutation evidence without adding Stryker dependencies to `package.json`.

4. **Isolated `fix:` commit for manual deferred-coverage bug discovered by B1.1**
   - *Selected:* With explicit maintainer approval, commit `b8d15e2` (`fix: omit period kind from deferred manual sync coverage`) changed `scripts/timeline/synchronize.ts` lines 297 and 346 so manual-mode failures inside `runLane` do not spread `kind: 'interval'` into `coverageSchema.parse(...)` (a `z.strictObject`).
   - *Alternatives:* Switch B1.1 to automatic `'recent'` mode and defer the bug to a separate PR.
   - *Rationale & consequence:* Keeps B1.1 covering the exact manual-mode contract while all other production, config, and data files remain identical to `main`.

## Milestones

### 1. Shared sync test harness + identity, privacy, and historical immutability

**Behavior produced:** Shared test builders in `tests/fixtures/sync-harness.ts` (to prevent `jscpd` clones across milestones) and behavioral coverage in `tests/behavior/sync-identity-and-privacy.test.ts` for account identity checks, private/other-account filtering in Search and Events, and preserving stored historical subjects during re-synchronization.

**Files to create:**
- `tests/fixtures/sync-harness.ts` — small reusable helpers built on `tests/fixtures/public-activity.ts` and `tests/fixtures/temporary-roots.ts`: `syncStore(root, clock?)`, `searchBody(items, overrides?)`, `watchEvent(id, createdAt, overrides?)`, `pushEvent(id, createdAt, overrides?)`, and `syncRouteClient(route, options?)` recording `{ path, query, authenticated }` requests with default responses for `/users/renanfranca`, `/events/public`, `/search/*`, and `/repos/example/project`.
- `tests/behavior/sync-identity-and-privacy.test.ts`

**Behavioral scenarios and acceptance criteria:**

| ID | Source contract | Context | Action | Expected observable result | Mutation proof (must fail test) |
| --- | --- | --- | --- | --- | --- |
| B1.1 | `synchronize.ts:290-297` | `/users/renanfranca` returns mismatch on `login` (`'otheruser'`), `id` (`9999999`), or `created_at` (`'2014-01-01T00:00:00Z'`), tested independently via `it.each` | `synchronize` for `date=2026-12-19` at `2026-12-20T12:00:00Z` | `result.failed === true`; `events` is `[]`; `settled` is `{}`; month `2026-12` coverage records `status: 'deferred'` with `reasons: ['identity-or-acquisition-failed']` for both `rest-events` and `rest-search`; zero requests to `/search/*` or `/events/public` | Relaxing any of the three comparisons on L290 or emptying `coverage` on L297 fails the corresponding case |
| B1.2 | `synchronize.ts:137-140`, `visibility.ts:6-9` | Search returns (a) PR hit with `user: renan, private: true`, (b) PR hit with `user: maintainer`, and (c) commit hit with `author: maintainer` (no `user` field) on `2026-12-19` | `acquireSearch` for `date=2026-12-19` | `result.failed === false`; `events` is `[]`; `captures` is `[]`; `settled` is `[{ from: '2026-12-19', to: '2026-12-19' }]`; zero requests outside `/search/*` | Disabling `explicitlyPrivate` (L137), flipping `query.action === 'commit'` (L138), or removing `if (!relevant) return` (L140) triggers `WithheldResource`, setting `failed: true` and recording captures |
| B1.3 | `synchronize.ts:222`, `visibility.ts:6-9` | Events feed returns (a) `WatchEvent` with `actor: renan, public: false` and (b) `WatchEvent` with `actor: maintainer, public: true` on `2026-12-19` | `acquireEvents` for `date=2026-12-19` at `2026-12-20T12:00:00Z` | `result.failed === false`; `events` is `[]`; `captures` is `[]`; `settled` is `[{ from: '2026-12-19', to: '2026-12-19' }]`; zero `/repos/*` requests | Changing `||` to `&&` or removing either branch on L222 triggers `WithheldResource`, setting `failed: true` and recording captures |
| B1.4 | `synchronize.ts:303`, `reconcile.ts:88`, `normalize.ts:36-77` | Store holds a `pr_merged` event from `rest-events` (`subject: 'Original title'`, `repository: { id: 42, name: 'example/project' }`, `timestamp: '2026-11-30T12:28:52Z'`, `actor: maintainer`, `author: renan`, `sourceRefs: [{ source: 'rest-events', id: '900' }]`). Search `merged:` returns a hit without `merged_at`/`merged_by` (`{ number: 7, user: renan, title: 'Renamed title', repository_url: 'https://api.github.com/repos/example/project', pull_request: {} }`); `/pulls/7` returns `{ ...pr, title: 'Renamed title' }` | `synchronize` for `date=2026-11-30` at `2026-12-01T12:00:00Z` | `result.failed === false`; stored `pr_merged` retains `subject: 'Original title'` and merges both `rest-events` (`900`) and `rest-search` (`pr_merged:7`) in `sourceRefs` | Changing `preserveExisting: true` to `false` on L303 overwrites `subject` to `'Renamed title'` because `authority(rest-search) > authority(rest-events)` and `known.find` does not match before detail enrichment |

**Validation:**
- `npx vitest run tests/behavior/sync-identity-and-privacy.test.ts` passes.
- `npx eslint tests/fixtures/sync-harness.ts tests/behavior/sync-identity-and-privacy.test.ts && npm run dup:sensor && npm run typecheck` exits 0.
- Targeted mutations in a temporary copy outside the repo fail B1.1–B1.4 as stated above.

---

### 2. Manual periods, future rejection, and ongoing partial day

**Behavior produced:** Behavioral coverage in `tests/behavior/manual-period-synchronization.test.ts` for future period rejection, clamping an ongoing day at `now`, partial-day coverage/settlement, keeping `recentThrough` unchanged in manual mode, and `archiveManual: false` in manual mode.

**File to create:** `tests/behavior/manual-period-synchronization.test.ts`

**Behavioral scenarios and acceptance criteria:**

| ID | Source contract | Context | Action | Expected observable result | Mutation proof (must fail test) |
| --- | --- | --- | --- | --- | --- |
| B2.1 | `synchronize.ts:344`, `calendar.ts:46-51` | Manual `date=2026-12-20` (`bounds.start = 2026-12-20T03:00:00Z`), tested at both `now = 2026-12-20T02:59:59Z` (`start > now`) and `now = 2026-12-20T03:00:00Z` (`start === now`) | `synchronize` with that period and `now` | Rejects (throws) and makes zero HTTP requests | Changing `>=` to `>` or removing the guard on L344 allows the boundary/future run to proceed and call GitHub |
| B2.2 | `synchronize.ts:45-46,65-66,281,345,362`, `snapshot-store.ts:346` | Store initialized with `recentFrom: '2026-12-19'` and `recentThrough: null`. Feed contains one `WatchEvent` at `2026-12-20T14:00:00Z` (before `now`) and one at `2026-12-20T15:00:00Z` (at `now`). Config passes `{ enabled: 'true', from: '2026-01-01' }` | Manual `synchronize` for `from=2026-12-19&to=2026-12-20` at `now = 2026-12-20T15:00:00Z` | `result.failed === false`; `result.archiveManual === false`; only the `14:00:00Z` event is stored (`15:00:00Z` excluded); Search queries clamp upper bound to `2026-12-20T14:59:59Z`; `2026-12-19` is `consulted` and settled for both lanes; `2026-12-20` is `partial` with reason `'partial-day'` and NOT settled; `manifest.recentThrough` stays `null` | Removing clamp on L345 admits `15:00:00Z` and settles `2026-12-20`; breaking `partial` on L45/L46/L65 settles `2026-12-20` or drops `'partial-day'`; changing `forward = false` to `true` on L281 advances `recentThrough` to `'2026-12-19'`; changing `&&` to `||` on L362 makes `archiveManual` `true` |

**Validation:**
- `npx vitest run tests/behavior/manual-period-synchronization.test.ts` passes.
- `npx eslint tests/behavior/manual-period-synchronization.test.ts && npm run dup:sensor && npm run typecheck` exits 0.
- Targeted mutations in a temporary copy outside the repo fail B2.1–B2.2 as stated above.

---

### 3. Search invalid responses, pagination/saturation, failure isolation, and unknown dates

**Behavior produced:** Behavioral coverage in `tests/behavior/search-acquisition-edges.test.ts` for malformed responses, multi-page pagination, single-day saturation/incompleteness/10-page cap, per-day error isolation, optional detail fallback, and `dateUnknown` capture provenance.

**File to create:** `tests/behavior/search-acquisition-edges.test.ts`

**Behavioral scenarios and acceptance criteria:**

| ID | Source contract | Context | Action | Expected observable result | Mutation proof (must fail test) |
| --- | --- | --- | --- | --- | --- |
| B3.1 | `synchronize.ts:93` | `/search/issues` returns `{ total_count: '1', incomplete_results: false, items: [] }` or `{ total_count: 0, incomplete_results: 'false', items: [] }` (`it.each`) | `acquireSearch` for `date=2026-12-19` | `result.failed === true`; `settled` is `[]`; coverage has `status: 'partial'` and reason `'search-failed'` | Removing either type check on L93 accepts the malformed payload |
| B3.2 | `synchronize.ts:88,104-107` | `/search/commits` returns 2 pages linked by `Link: <...&page=2>; rel="next"`, `total_count: 2`, 1 valid commit on each page; other 3 queries empty | `acquireSearch` for `date=2026-12-19` | `result.failed === false`; `settled` is `[{ from: '2026-12-19', to: '2026-12-19' }]`; `events` contains both commits | Breaking pagination stops at page 1 (`seen < expected` fails) or omits commit 2 |
| B3.3 | `synchronize.ts:88,94,102,109` | Single day `date=2026-12-19`: (a) `total_count: 1001, incomplete_results: false, items: []`; (b) `total_count: 0, incomplete_results: true, items: []` (`seen === expected`); (c) 10 pages each with `total_count: 10, incomplete_results: false`, 1 commit per page (`seen === 10 === expected`), and `Link: <...&page=N+1>; rel="next"` even on page 10 | `acquireSearch` for `date=2026-12-19` | All 3 cases return `result.failed === true`, `settled: []`, and coverage reason `'search-incomplete'`; case (a) does not split recursively; case (c) stops after exactly 10 requests for `/search/commits` (never requests page 11) | Changing `period.from < period.to` to `<=` on L94 breaks (a); mutating `complete = false` to `true` on L102 breaks (b); removing `next` on L109 or changing `< 10` on L88 breaks (c) |
| B3.4 | `synchronize.ts:143,157-159` | Two-day window `from=2026-12-18&to=2026-12-19`: `pr_merged` returns 1 hit on `2026-12-18T12:00:00Z` without `merged_by`, and `/repos/example/project/pulls/7` returns `503` | `acquireSearch` for `from=2026-12-18&to=2026-12-19` | `result.failed === true`; `2026-12-19` is `consulted` and settled (`[{ from: '2026-12-19', to: '2026-12-19' }]`); `2026-12-18` is `partial` with reason `'unverified-resource'` and NOT settled | Removing `if (candidateTime) affected = ...` on L143 leaves `2026-12-19` unsettled |
| B3.5 | `synchronize.ts:151,169`, `normalize.ts:61-68`, `evidence.ts:15-24` | `issue_opened` returns 1 hit on `2026-12-19T12:00:00Z` with `number: 8`, `user: renan`, no `title`; `/repos/example/project/issues/8` returns `503` | `acquireSearch` for `date=2026-12-19` | `result.failed === false`; `settled` is `[{ from: '2026-12-19', to: '2026-12-19' }]`; `events` has 1 event with `subject: 'Issue #8'`; coverage is `partial` with `'optional-detail-unavailable'`; original capture has `gaps: ['optional-detail-unavailable']` and `retryable` not `true` | Removing L151 drops `'optional-detail-unavailable'` from coverage; breaking L169 drops `gaps` from capture |
| B3.6 | `synchronize.ts:119,148,161,168,171`, `analysis-export.ts:77` | Window `from=2026-12-18&to=2026-12-19`: (a) `pr_merged` hit with `user: renan` and invalid `pull_request.merged_at: 'not-a-date'` whose `/pulls/7` returns `503`; (b) `pr_merged` hit with `user: renan` and no `merged_at` whose `/pulls/7` succeeds with `merged_at: '2026-12-19T12:28:52Z'` | `acquireSearch` for `from=2026-12-18&to=2026-12-19` | In (a): `result.failed === true`, original capture is retained with `dateUnknown: true`, `actionRange: { kind: 'interval', from: '2026-12-18', to: '2026-12-19' }`, `retryable: true`, `gaps: ['unverified-resource']`. In (b): `result.failed === false`, original capture has `dateUnknown: undefined` and `day: '2026-12-19'` | Breaking L119/L161/L171 drops capture or `dateUnknown`/`actionRange` in (a); mutating `timestamp ??= candidate.timestamp` to `&&=` on L148 wrongly sets `dateUnknown: true` in (b) |

**Validation:**
- `npx vitest run tests/behavior/search-acquisition-edges.test.ts` passes.
- `npx eslint tests/behavior/search-acquisition-edges.test.ts && npm run dup:sensor && npm run typecheck` exits 0.
- Targeted mutations in a temporary copy outside the repo fail B3.1–B3.6 as stated above.

---

### 4. Events 30-day retention, pagination boundaries, error isolation, and upper bound filtering

**Behavior produced:** Behavioral coverage in `tests/behavior/events-acquisition-edges.test.ts` for expired and partially expired retention windows, early pagination stop vs. boundary continuation, empty page 2 failure with partial settlement, per-item error isolation, and filtering out child commits at or after `bounds.end`.

**File to create:** `tests/behavior/events-acquisition-edges.test.ts`

**Behavioral scenarios and acceptance criteria:**

| ID | Source contract | Context | Action | Expected observable result | Mutation proof (must fail test) |
| --- | --- | --- | --- | --- | --- |
| B4.1 | `synchronize.ts:190-193` | `now = 2026-12-20T12:00:00Z` (retention cutoff `2026-11-20T12:00:00Z`), period `from=2026-11-01&to=2026-11-10` | `acquireEvents` | Zero HTTP requests; `result.failed === false`; `settled` is `[{ from: '2026-11-01', to: '2026-11-10' }]`; coverage is `partial` with `'events-missed-window'` and `'events-retention-limit'` | Removing L190–L193 makes an HTTP call or drops `'events-missed-window'` |
| B4.2 | `synchronize.ts:190-192` | `now = 2026-12-20T12:00:00Z` (cutoff local date `2026-11-20`), period `from=2026-11-19&to=2026-11-22`, feed returns 1 `WatchEvent` on `2026-11-22T12:00:00Z` | `acquireEvents` | `result.failed === false`; 1 event on `2026-11-22`; `settled` is `[{ from: '2026-11-19', to: '2026-11-22' }]`; `2026-11-19..2026-11-20` is `partial` with `'events-missed-window'`; `2026-11-21..2026-11-22` is `consulted` without `'events-missed-window'` | Removing L190–L192 drops `'events-missed-window'` on `2026-11-19..2026-11-20` |
| B4.3 | `synchronize.ts:245` | Period `from=2026-12-18&to=2026-12-19` at `now = 2026-12-20T12:00:00Z`, page 1 includes `Link: <...&page=2>; rel="next"`. (a) Page 1 has an event on `2026-12-17T15:00:00Z` (`oldest < period.from`); (b) Page 1 has an event on `2026-12-18T15:00:00Z` (`oldest === period.from`) and page 2 has an event on `2026-12-18T10:00:00Z` | `acquireEvents` | In (a): only page 1 is requested, `settled` is `[{ from: '2026-12-18', to: '2026-12-19' }]`. In (b): both pages 1 and 2 are requested and both events are collected | Removing L245 fetches page 2 in (a); mutating `<` to `<=` on L245 skips page 2 in (b) |
| B4.4 | `synchronize.ts:205,251` | Period `from=2026-12-18&to=2026-12-19` at `now = 2026-12-20T12:00:00Z`. Page 1 returns two `WatchEvent` items (`2026-12-19T12:00:00Z` and `2026-12-18T12:00:00Z`) with `Link: <...&page=2>; rel="next"`; page 2 returns `[]` | `acquireEvents` | `result.failed === true`; both page-1 events are kept; `2026-12-19` is `consulted` and settled (`[{ from: '2026-12-19', to: '2026-12-19' }]`); `2026-12-18` is `partial` with `'events-failed'` and NOT settled | Removing L205 succeeds instead of failing; replacing `oldest ?? period.to` with `period.to` on L251 leaves `2026-12-19` unsettled |
| B4.5 | `synchronize.ts:221,232-239` | Period `from=2026-12-18&to=2026-12-19` at `now = 2026-12-20T12:00:00Z`. Page 1 returns (1) a `PullRequestEvent` on `2026-12-18T12:00:00Z` with invalid non-numeric `id: 'bad-id'` (causes `normalizeEvent` to throw `WithheldResource`) and (2) a valid `WatchEvent` on `2026-12-19T12:00:00Z` | `acquireEvents` | `result.failed === true`; `WatchEvent` on `2026-12-19` is collected and `2026-12-19` is settled (`[{ from: '2026-12-19', to: '2026-12-19' }]`); `2026-12-18` is `partial` with `'unverified-resource'` and NOT settled; retryable capture saved for `'bad-id'` with `gaps: ['unverified-resource']` | Removing L221 leaves `2026-12-19` unsettled; breaking catch block L232–L235 aborts the page or drops `'unverified-resource'`/`retryable` |
| B4.6 | `synchronize.ts:225`, `normalize.ts:257-270` | `date=2026-12-19` (`bounds.end = 2026-12-20T03:00:00.000Z`), `now = 2026-12-20T12:00:00Z`. Page 1 returns a `PushEvent` at `2026-12-19T23:00:00Z` with two inline `payload.commits` by `renan`: commit 1 at `2026-12-20T02:59:59Z` (`< bounds.end`) and commit 2 at `2026-12-20T03:00:00Z` (`=== bounds.end`) | `acquireEvents` | `result.failed === false`; `events` contains the `push` and commit 1, and excludes commit 2 | Removing `.filter(...)` or changing `<` to `<=` on L225 admits commit 2 |

**Validation:**
- `npx vitest run tests/behavior/events-acquisition-edges.test.ts` passes.
- `npx eslint tests/behavior/events-acquisition-edges.test.ts && npm run dup:sensor && npm run typecheck` exits 0.
- Targeted mutations in a temporary copy outside the repo fail B4.1–B4.6 as stated above.

---

### 5. Orchestration, historical backfill gating, `lastUpdated`, context scope, and return contract

**Behavior produced:** Behavioral coverage in `tests/behavior/sync-orchestration-and-backfill.test.ts` (split into a second file if needed to stay comfortably below 200 counted lines) for `PushEvent` compare reuse/retry, historical backfill gates and 30-day retention boundary, `manifest.lastUpdated` advancement rules, context repository scoping, and `state.retryAt`/`archiveManual`.

**File(s) to create:** `tests/behavior/sync-orchestration-and-backfill.test.ts` (and optionally `tests/behavior/sync-metadata-and-context-scope.test.ts` if splitting keeps each file well below 200 counted lines).

**Behavioral scenarios and acceptance criteria:**

| ID | Source contract | Context | Action | Expected observable result | Mutation proof (must fail test) |
| --- | --- | --- | --- | --- | --- |
| B5.1 | `synchronize.ts:284-285`, `normalize.ts:272` | Store contains a stored `original` capture for `PushEvent` id `'501'` (`before`/`head` distinct 40-hex SHAs): (a) `source: 'rest-events'`, non-retryable; (b) `source: 'rest-events'`, `retryable: true`; (c) `source: 'gharchive'`, non-retryable. Feed returns `PushEvent` `'501'` on `2026-12-19`; `/compare/...` returns 1 ahead commit by `renan` | `synchronize` for `date=2026-12-19` at `2026-12-20T12:00:00Z` | In (a): zero `/compare/` requests. In (b) and (c): `/compare/` IS requested, compared commit is stored, and `result.failed === false` | Removing L284–L285 triggers `/compare/` in (a); dropping `!capture.retryable` or `capture.source === 'rest-events'` suppresses `/compare/` in (b) or (c) |
| B5.2 | `synchronize.ts:327-328`, `github-rest.ts:102` | Automatic sync with `{ enabled: 'true', from: '2026-10-01' }`: (a) `anchor = '2026-11-25'`, `now = 2026-12-20T12:00:00Z` (`through = '2026-12-19'`), `rest-search` settled `2026-11-25..2026-12-19` and `rest-events` unsettled (`2026-12-01..2026-12-18` remains pending after one monthly slice, `failed === false`); (b) symmetric with `rest-events` settled and `rest-search` unsettled; (c) `anchor = '2026-12-19'`, `2026-12-19` settled for both lanes and `2026-11-01..2026-12-18` settled for `rest-search`, client seeded with `retryAt: now + 60000`; (d) same as (c) with `retryAt: now` | `synchronize(..., 'recent', ...)` | In (a), (b), and (c): `result.failed === false`, zero historical Search requests for `2026-10`, and month `2026-10` has no coverage or `rest-events` settlement. In (d): `result.failed === false` and `2026-10` IS consulted and settled | Changing `sources.some` to `every` on L327 breaks (a)/(b); removing `!forwardPending` breaks (a)/(b); removing `client.retryAt <= now` on L328 triggers `429` (`failed: true` and `2026-10` deferred/expired) in (c); changing `<=` to `<` skips `2026-10` in (d) |
| B5.3 | `synchronize.ts:332-337` | Automatic sync with `{ enabled: 'true', from: '2026-11-19' }` at `now = 2026-12-20T03:00:00Z` (`through = '2026-12-18'`, `anchor = '2026-12-18'`, `2026-12-18` settled for both): (a) slice `2026-12-01..2026-12-17` (within 30 days); (b) with `2026-11-20..2026-12-17` settled for `rest-search`, next slice is `2026-11-19..2026-11-19` (`old.end = 2026-11-20T03:00:00.000Z === now - 30 * dayMs`) | `synchronize(..., 'recent', ...)` | In (a): `rest-search` settles `2026-12-01..2026-12-17`, while `rest-events` settled stays `[{ from: '2026-12-18', to: '2026-12-18' }]` (no `events-missed-window`). In (b): `rest-events` marks `2026-11-19` settled with `'events-missed-window'` | Mutating L332 to `true` or `now + 30 * dayMs` settles `rest-events` in (a); changing `<=` to `<` on L332 skips `rest-events` expiration in (b) |
| B5.4 | `synchronize.ts:278,307,336`, `snapshot-store.ts:372` | Store initialized with injectable clock at `t0 = '2026-12-20T10:00:00Z'`, then clock set to `t1 = '2026-12-20T12:00:00Z'`: (a) `'recent'` where all GitHub calls return `503`; (b) `'recent'` with `anchor..through` settled and expired historical slice `2026-10` where historical Search returns `503`; (c) manual `from=2026-12-18&to=2026-12-19` where Events returns `503` and Search settles `2026-12-19` (0 events) while failing `2026-12-18`; (d) manual `date=2026-12-19` where Search returns `503` and Events collects 1 `WatchEvent` on page 1 then fails page 2 (`503`, 0 settled) | `synchronize` | `manifest.lastUpdated === t0` in (a) and (b); `manifest.lastUpdated === t1` in (c) and (d) | Changing `successful: false` to `true` on L278 breaks (a), on L336 breaks (b); dropping `result.settled.length > 0` on L307 breaks (c); dropping `result.events.length > 0` on L307 breaks (d) |
| B5.5 | `synchronize.ts:355` | Store holds 3 `ref_created` events in 3 distinct repos (none pending): `example/earlier` on `2026-12-18`, `example/consulted` on `2026-12-19`, and `example/later` on `2026-12-20` | Manual `synchronize` for `date=2026-12-19` at `2026-12-21T12:00:00Z` with empty Search/Events | Context requests `/repos/example/consulted` only (`context.repositories.refreshed === 1`), and makes zero requests for `/repos/example/earlier` or `/repos/example/later` | Breaking `event.localDate >= range.from && event.localDate <= range.to` (either bound or `&&` -> `||`) on L355 requests earlier or later repositories |
| B5.6 | `synchronize.ts:362`, `cli.ts:63` | (a) Authenticated client (`token: 'test-token'`) receives `429` with `retry-after: 300` on `/search/issues` at `now = 2026-12-20T12:00:00Z`; (b) Automatic sync with `{ enabled: 'false', from: '2026-01-01' }` and no rate limit | `synchronize` | In (a): `result.failed === true` and `result.state.retryAt === now + 300000`. In (b): `result.archiveManual === false` and `result.state.retryAt === undefined` | Breaking `client.retryAt || undefined` or `automatic && history.enabled` on L362 fails (a) or (b) |

**Validation:**
- `npx vitest run tests/behavior/sync-orchestration-and-backfill.test.ts` (and companion file if split) passes.
- `npx eslint tests/behavior/sync-*.test.ts && npm run dup:sensor && npm run typecheck` exits 0.
- Targeted mutations in a temporary copy outside the repo fail B5.1–B5.6 as stated above.

---

### 6. Final Stryker confirmation and full repository validation

**Behavior produced:** Measured mutation-score confirmation for `scripts/timeline/synchronize.ts` in an isolated temporary copy (deleted afterward) and full passing repository verification.

**Procedure:**
1. Copy the repository into a temporary directory outside `/home/renanfranca/projects/github-timeline` (e.g., `mktemp -d /tmp/stryker-sync-verify-XXXXXX` with a `trap` to delete on exit), run `npm ci`, install `@stryker-mutator/core` and `@stryker-mutator/vitest-runner` inside the temporary copy only, and run Stryker mutating only `scripts/timeline/synchronize.ts`.
2. Record final mutant counts (`killed`, `timeout`, `survived`, `no coverage`, `errors`, score) in `Progress` alongside the baseline (`465 killed, 44 timeout, 166 survived, 31 no coverage` of 706), and list the categories of any remaining survivors (confirming none is an unguarded behavioral gap from Milestones 1–5).
3. Delete the temporary directory completely and confirm it is gone.
4. Run all final validation commands in the real repository and record observed results in `Progress`.

## Progress

- [x] Planning baseline at `1284002` (2026-12-26): 183 unit tests across 33 files passed; baseline Stryker 10 run on `scripts/timeline/synchronize.ts` in a temporary copy produced 706 mutants (465 killed, 44 timeout, 166 survived, 31 no coverage, 0 errors; 72.10% total / 75.41% covered).
- [x] Bugfix commit `b8d15e2` (`fix: omit period kind from deferred manual sync coverage`): fixed `scripts/timeline/synchronize.ts` L297 and L346 after B1.1 exposed a `ZodError: Unrecognized key: "kind"` in manual-mode deferred coverage.
- [x] Milestone 1: created `tests/fixtures/sync-harness.ts` and `tests/behavior/sync-identity-and-privacy.test.ts` (B1.1–B1.4). Targeted mutations in temp copy killed 9/9 (`B1.1-login`, `B1.1-id`, `B1.1-created_at`, `B1.1-coverage`, `B1.2-private`, `B1.2-author`, `B1.2-relevant`, `B1.3-or-to-and`, `B1.4-preserve`).
- [x] Milestone 2: created `tests/behavior/manual-period-synchronization.test.ts` (B2.1–B2.2). Targeted mutations in temp copy killed 5/5 (`B2.1-ge-to-gt`, `B2.2-clamp`, `B2.2-partial`, `B2.2-forward`, `B2.2-archiveManual`).
- [x] Milestone 3: created `tests/behavior/search-acquisition-edges.test.ts` (B3.1–B3.6). Targeted mutations in temp copy killed 11/11 (`B3.1-total_count`, `B3.1-incomplete`, `B3.2-page1`, `B3.3-split`, `B3.3-complete`, `B3.3-cap`, `B3.3-next-flag`, `B3.4-affected`, `B3.5-optional`, `B3.6-dateUnknown`, `B3.6-timestamp`).
- [x] Milestone 4: created `tests/behavior/events-acquisition-edges.test.ts` (B4.1–B4.6). Targeted mutations in temp copy killed 7/7 (`B4.1-retention`, `B4.2-missed`, `B4.3-early-stop`, `B4.4-empty-page`, `B4.4-oldest-fail`, `B4.5-affected`, `B4.6-filter-lt`).
- [x] Milestone 5: created `tests/behavior/sync-orchestration-and-backfill.test.ts` (B5.1–B5.3) and `tests/behavior/sync-metadata-and-context-scope.test.ts` (B5.4–B5.6). Targeted mutations in temp copy killed 14/14 after tightening B5.2 historical slice assertions (`B5.1-retryable`, `B5.1-source`, `B5.2-some-to-every`, `B5.2-forwardPending`, `B5.2-retryAt-le`, `B5.3-retention-le`, `B5.4-init-succ`, `B5.4-hist-succ`, `B5.4-settled-len`, `B5.4-events-len`, `B5.5-lower`, `B5.5-upper`, `B5.6-retryAt`, `B5.6-archiveManual`).
- [x] Milestone 6: final Stryker 10 run on `scripts/timeline/synchronize.ts` in an isolated temporary copy (deleted via `trap`) produced 707 valid mutants: 601 killed, 12 timeout, 81 survived, 13 no coverage, 0 errors (86.70% total / 88.33% covered; +14.60pp total / +12.92pp covered over baseline). Remaining survivors/no-coverage items match the explicitly excluded categories (unreachable `L153-L155`, `'unresolved'` fallbacks `L164-L167`, internal `Error` strings, `kind` labels, `reasons` sorting/coalescing, `?? []` defaults, and equivalent `L345` `>` vs `>=`).
- [x] Final validation passed (2026-12-26): `npm run verify` exit 0 (ESLint 0 errors, `SENSOR jscpd: PASS (0 findings)`, `vue-tsc` 0 errors, Vitest 39 files / 216 passed, `timeline:validate` OK, `docs:build` OK, Playwright 128/128 passed), `npm run secret:sensor` (`SENSOR gitleaks: PASS (0 findings)`), `git diff --check` exit 0, no `/tmp/stryker-*` or `/tmp/sync-mut-*` directories left on disk, and only `scripts/timeline/synchronize.ts` changed outside `tests/` and this plan (commit `b8d15e2`).

## Validation

Final validation commands to run after Milestone 6 (every item must exit 0 or print as stated before committing):

- `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$HOME/.local/bin:$PATH"`
- `npm run verify` — exits 0 (ESLint, `dup:sensor` with 0 clones, `typecheck`, full Vitest suite retaining all 183 baseline test names plus the new tests, `timeline:validate`, `docs:build`, and full Playwright e2e suite).
- `npm run secret:sensor` — prints `SENSOR gitleaks: PASS (0 findings)` (never `UNAVAILABLE`).
- `git diff --exit-code main -- src scripts ':!scripts/timeline/synchronize.ts' docs timeline-data .github playwright.config.ts eslint.config.js .jscpd.json package.json` — exits 0 (no production or config changes beyond `b8d15e2` in `scripts/timeline/synchronize.ts`).
- `git status --porcelain --untracked-files=all` — shows only files under `tests/` and `.agent/execplans/cover-synchronize-behavior.md`.
- `git diff --check` — exits 0.
- Confirm no temporary `/tmp/stryker-*` or mutation copy remains on disk.
