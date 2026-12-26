# Retire legacy recovery and offline storage migrations

## Purpose and success

All 627 legacy timeline events imported before original source capture began have reached terminal resolution in `main` at commit `ecbafda` (`606 recovered`, `21 unavailable`, `0 missing`, `0 legacyAttempts`, `legacyRecovery.pending` empty). The runtime recovery engine (`scripts/timeline/recover-legacy.ts`) is now a permanent no-op, the offline `v1`/`v2`/`v3 → v4` migration code is no longer needed because the repository dataset is versioned directly in Git and backward compatibility is not required, and the legacy tracking fields in `timeline-data/manifest.json` add ~650 lines of obsolete metadata.

After this work:

- `scripts/timeline/recover-legacy.ts` and all offline storage migration commands/code (`timeline:migrate`, `migrateLegacy`, `migrateManifest`, `SnapshotStore.migrate`, `migrateCollectorState`) are removed.
- Canonical storage uses `storageVersion: 5`, dropping `legacySources`, `legacyAttempts`, and `legacyRecovery` from the schema, snapshot updates, and `timeline-data/manifest.json`.
- `timeline:export` returns the four keys `from`, `to`, `events`, and `records` (no `legacy` key).
- Existing captures with `kind: "later-recovery"` in `timeline-data/source-indexes/` remain valid truthful provenance, and all 2,746 canonical events (including the 21 events without source captures) remain intact through validation, rebuild, export, and public projection.
- The public site projection (`docs/public/data/`) is byte-for-byte unchanged.

Observable success:

- `npm run timeline:validate` exits 0 and reports `Validated 2746 events across 12 months.` against the cleaned `storageVersion: 5` `timeline-data/manifest.json`.
- `npm run timeline:prepare && npx --no-install tsx scripts/timeline/cli.ts validate-public` exits 0 and prints the exact baseline public manifest SHA-256 `bc4fd5d3dd696f76ffb741b1d4eccf5a0369b7a8c56c6edbf4105f46015b0866`.
- `npm run --silent timeline:export -- --date 2026-11-24` returns JSON with keys `["events","from","records","to"]` (no `legacy` key) and includes capture-less event `event:21142227838`.
- `npx --no-install tsx scripts/timeline/cli.ts migrate` exits 1 with an actionable command usage error that does not list `migrate`.
- All behavior tests, structural sensors (`eslint`, `jscpd`), typecheck, build, e2e tests, and `gitleaks` pass.

## Context and limits

- Base: `main` at `ecbafda` (`chore: complete legacy timeline data recovery`). Starting worktree is clean except this plan file (`.agent/execplans/retire-legacy-recovery.md`).
- Baseline observations captured read-only during planning at `ecbafda`:
  - `timeline-data/manifest.json`: `storageVersion: 4`, 12 months, 2,746 events; `legacySources` has `606 recovered` and `21 unavailable` (`0 missing`); `legacyAttempts` is `{}`; `legacyRecovery.pending` is `{}`.
  - The 21 previously-`unavailable` events (`2026-11-20` to `2026-11-24`) are exclusively non-detail event types: `star` (2), `push` (11), `ref_created` (3), `ref_deleted` (5). None are selected by `captureContext` / `backfillContext`, and all 21 are preserved across `timeline:rebuild` because `reconcile(previous, incoming, preserveExisting = true)` retains accepted events even without captures.
  - `npx --no-install tsx scripts/timeline/cli.ts validate-public` printed `bc4fd5d3dd696f76ffb741b1d4eccf5a0369b7a8c56c6edbf4105f46015b0866`.
- Public site contract (`src/timeline/dataset.ts`, `docs/public/data/`, `publicVersion = 2`) has zero dependency on `storageVersion` or any legacy field and must remain unchanged.
- `kind: 'later-recovery'` in `scripts/timeline/adapters/source-store.ts` (`metadataSchema`, line 15) MUST be kept because existing immutable entries in `timeline-data/source-indexes/*.json` record `kind: "later-recovery"` as truthful capture provenance.
- `scripts/timeline/visibility.ts` exports (`publicRepository`, `confirmedUnavailable`, `WithheldResource`) are still used by `scripts/timeline/normalize.ts` and `scripts/timeline/context.ts`; do not remove them.
- Sensor rules (`AGENTS.md`):
  - Run `npm run verify` and `npm run secret:sensor` before calling work done; `secret:sensor` requires `gitleaks` on `PATH` and must report `PASS (0 findings)`, never `UNAVAILABLE`.
  - Never disable an ESLint/sensor rule, lower severity, raise thresholds, narrow scan paths, add suppressions, or add any file to the pending refactor list in `eslint.config.js` (`scripts/timeline/context.ts`, `scripts/timeline/synchronize.ts`, `scripts/timeline/adapters/snapshot-store.ts`, `scripts/timeline/normalize.ts`).
  - Prepend `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$HOME/.local/bin:$PATH"` when running `npm`, `npx`, or `gitleaks` in shells where nvm/local bin are not on default `PATH`.
- Unchanged: `.github/workflows/publish.yml`, `scripts/timeline/persist-snapshot.sh`, `timeline-data/objects/`, `timeline-data/source-indexes/`, `timeline-data/source-objects/`, `src/`, `docs/`.

## Decisions

- **Bump canonical manifest to `storageVersion: 5` and remove `legacySources`, `legacyAttempts`, and `legacyRecovery` instead of keeping `storageVersion: 4` read-only.**
  - Alternatives considered: (a) keep `storageVersion: 4` with `legacySources` read-only for `timeline:export`; (b) keep `storageVersion: 4` and drop only `legacyAttempts`/`legacyRecovery`.
  - Rationale: maintainer explicitly confirmed no backward compatibility is needed and requested full removal now that all 627 legacy rows are settled. Bumping `storageVersion` to `5` makes the incompatible schema cleanup explicit and matches prior storage version transitions.
  - Consequence: older v1–v4 manifests are rejected with an explicit unsupported-version error; `timeline:export` drops its `legacy` key; `timeline-data/manifest.json` shrinks by ~650 lines in the same change.
- **Remove `timeline:migrate` and all offline `v1`/`v2`/`v3 → v4` migration code in this same change.**
  - Alternative considered: defer migration removal to a separate PR.
  - Rationale: maintainer approved removing offline migrations together with legacy recovery; the canonical dataset is versioned in Git and already past v1–v3, and removing ~110 lines of migration schemas/helpers materially reduces `scripts/timeline/adapters/snapshot-store.ts` (a file on the `eslint.config.js` pending refactor list).
  - Consequence: `package.json`, `scripts/timeline/cli.ts`, `scripts/timeline/collector-state.ts`, and `scripts/timeline/adapters/snapshot-store.ts` drop all migration entry points; the two non-migration behaviors previously exercised inside `tests/behavior/storage-migration.test.ts` (preserving non-canonical monthly object bytes on window updates, and `collectorStateSchema` validation of `publicRetryAt`) are explicitly relocated to `tests/behavior/snapshot-transactions.test.ts` and `tests/behavior/rate-limits.test.ts`.
- **Retain `kind: 'later-recovery'` in `source-store.ts` as historical capture provenance.**
  - Alternative considered: rewrite `timeline-data/source-indexes/` to relabel old captures as `detail` or `original`.
  - Rationale: rewriting immutable content-addressed source indexes would misrepresent captures that were genuinely obtained after the original event window and create unnecessary object churn.
  - Consequence: `metadataSchema` in `scripts/timeline/adapters/source-store.ts` keeps `'later-recovery'` in its `kind` enum for reading/validating historical captures, while runtime `context.ts` only writes `'detail'` going forward.

## Milestones

### 1. Retire runtime recovery, offline migrations, and v4 legacy fields

Follow behavior-focused TDD: add/update the behavioral checks B1–B5 first so they fail against the current v4/legacy code (recording the red failure messages), then apply the production edits and remove the obsolete legacy-only tests and fixtures.

Behavioral expectations and planned tests:

- **B1 — `storageVersion: 5` contract and rejection of legacy manifests** (source: maintainer scope decision; `tests/behavior/snapshot-transactions.test.ts`):
  - Context/Action: initialize a fresh `SnapshotStore`, read its `manifest.json`; then overwrite `manifest.json` with `storageVersion: 4`, `storageVersion: 3`, and `storageVersion: 5` carrying an extra `legacySources: {}` property, calling `store.read()` / `store.validate()` for each.
  - Expected: freshly initialized manifest has `storageVersion: 5` and does not have keys `legacySources`, `legacyAttempts`, or `legacyRecovery`; `storageVersion: 4` and `storageVersion: 3` reject with `/Unsupported storage version/`; `storageVersion: 5` with `legacySources` fails strict schema validation.
  - Relocate from `tests/behavior/storage-migration.test.ts`: `keeps valid noncanonical monthly object bytes when only the display window changes` (same assertions, no migration helper).
- **B2 — Export returns 4 keys and rebuild preserves `later-recovery` captures and capture-less events** (source: maintainer scope decision & `personal-github-timeline.md` §5.3; `tests/behavior/source-evidence.test.ts`):
  - Context: a v5 `SnapshotStore` with one event linked to a capture with `kind: 'later-recovery'` and a second accepted `star` event with no source capture (representing the 21 capture-less historical events).
  - Action: call `store.validate()`, `store.rebuild()`, and `store.export({ from, to })`.
  - Expected: `validate()` accepts the `later-recovery` capture; `rebuild()` keeps both events; `Object.keys(exported).sort()` equals `['events', 'from', 'records', 'to']` (no `legacy` key); `exported.events` contains both events; `exported.records` contains the `later-recovery` capture with `kind: 'later-recovery'` in its provenance.
- **B3 — Context backfill uses `kind: 'detail'` and writes no legacy fields** (source: `context.ts` lines 264–303 & maintainer scope decision; `tests/behavior/context-backfill.test.ts`):
  - Context: update the existing `reports a deleted PR, a private repository and another author without publishing or retrying them` test to remove the `raw.legacySources` mutation and `manifest.legacySources` assertions.
  - Action: run `backfillContext(...)` and repeat it.
  - Expected: summary remains `{ captured: 0, unavailable: 3, notAuthored: 1, pending: 0, repositories: { refreshed: 1, unavailable: 1, pending: 0 } }`; `snapshot.manifest.context!.unavailable` contains the 3 unavailable hashes; the stored capture for `foreign` has `kind: 'detail'` (never `'later-recovery'`); `snapshot.manifest` has no `legacySources`, `legacyAttempts`, or `legacyRecovery`; repeat run makes 0 requests.
- **B4 — Collector state schema keeps `publicRetryAt` validation** (source: `.agent/execplans/surface-anonymous-rate-limit.md`, replacing coverage removed with `storage-migration.test.ts`; `tests/behavior/rate-limits.test.ts`):
  - Context/Action: call `collectorStateSchema.safeParse({ retryAt: 12345, publicRetryAt: 67890 })` and `collectorStateSchema.safeParse({ retryAt: 12345, publicRetryAt: -1 })`.
  - Expected: valid non-negative `publicRetryAt` returns `{ success: true, data: { retryAt: 12345, publicRetryAt: 67890 } }`; negative `publicRetryAt` returns `{ success: false }`.
- **B5 — CLI rejects `migrate` without listing it as valid** (source: maintainer scope decision; `tests/behavior/snapshot-transactions.test.ts` or focused CLI test):
  - Context/Action: spawn `scripts/timeline/cli.ts migrate` in a temporary directory.
  - Expected: exits non-zero (status 1) and stderr includes `Expected validate, validate-public, prepare, query, import, sync, context, export, rebuild, or remove` without `migrate`.

Production edits:

- Delete `scripts/timeline/recover-legacy.ts`.
- `scripts/timeline/adapters/source-store.ts`: remove `legacySourcesSchema` export; keep `'later-recovery'` in `metadataSchema.shape.kind`.
- `scripts/timeline/adapters/snapshot-store.ts`:
  - Remove `v2CollectorSchema`, `v2Schema`, `v3Schema`, `legacyCoverage`, `legacyMonth`, `legacySchema`, `migrateLegacy`, `migrateManifest`, and `SnapshotStore.migrate()`.
  - Inline `exclusions: z.array(digestSchema).refine(values => new Set(values).size === values.length)` in `collectorSchema`.
  - Update `storageSchema` to `storageVersion: z.literal(5)` and remove `legacySources`, `legacyAttempts`, and `legacyRecovery`.
  - Remove `legacySources`, `legacyAttempts`, and `recoveryConsultation` from `Update`.
  - Update `initialize()` to write `storageVersion: 5` without `legacySources` or `legacyAttempts`.
  - Simplify `readUnlocked(requireClean = false)` to reject `raw.storageVersion !== 5` with `new Error('Unsupported storage version: ' + String(raw.storageVersion))` and parse `storageSchema.parse(raw)`.
  - In `update()`, remove all `legacySources`, `legacyAttempts`, and `legacyRecovery` computation and omit those keys from `next`.
  - Remove unused imports (`monthEntrySchema`, `localDate`, `shiftDay`, `utcBounds`, `legacySourcesSchema`, `missingRanges`).
- `scripts/timeline/synchronize.ts`: remove `import { recoverLegacy } from './recover-legacy'` and the `recoverLegacy(...)` block (lines 345–353).
- `scripts/timeline/context.ts`: in `markUnavailable`, stop building or passing `legacySources`; when storing event detail captures (lines 296–302), emit `kind: 'detail'` directly without consulting `legacySources`.
- `scripts/timeline/analysis-export.ts`: remove the `legacy` property from the returned object in `exportEvidence` and remove the unused `logicalHash` import.
- `scripts/timeline/collector-state.ts`: remove `migrateCollectorState()` and the unused `existsSync` import.
- `scripts/timeline/cli.ts`: remove `migrateCollectorState` import, remove the `command === 'migrate'` branch, and remove `migrate, ` from the usage error message.
- `package.json`: remove the `"timeline:migrate"` npm script.

Test and fixture cleanup:

- Delete `tests/fixtures/legacy-store.ts`.
- Delete `tests/behavior/legacy-recovery.test.ts`, `tests/behavior/legacy-recovery-limits.test.ts`, `tests/behavior/legacy-recovery-scope.test.ts`, `tests/behavior/legacy-resource-lookup.test.ts`, `tests/behavior/legacy-search-recovery.test.ts`, and `tests/behavior/storage-migration.test.ts`.
- `tests/fixtures/public-activity.ts`: remove `legacySettled`, `migrateFromStorageVersion3`, and now-unused imports (`writeFileSync`, `join`, `SnapshotStore`).
- `tests/behavior/context-synchronization.test.ts`: verify the existing untouched pre-existing event test passes unchanged (or clarify wording if needed without changing behavior).

Validation:

- Before production edits: run `npx vitest run tests/behavior/snapshot-transactions.test.ts tests/behavior/source-evidence.test.ts tests/behavior/context-backfill.test.ts tests/behavior/rate-limits.test.ts` and record the red failures for B1, B2, B3, B5.
- After edits: run `npm run lint && npm run dup:sensor && npm run typecheck && npm run test:unit` and confirm exit 0.

Acceptance: B1–B5 pass, all remaining unit tests pass, zero lint/duplication/typecheck errors, and no file was added to the `eslint.config.js` pending refactor list.

### 2. Upgrade `timeline-data/manifest.json` to `storageVersion: 5` and verify real data invariants

Edits:

- Update `timeline-data/manifest.json`: set `storageVersion` to `5`, remove `legacySources`, `legacyAttempts`, and `legacyRecovery`, and serialize with canonical 2-space indentation + trailing newline (matching `serialize()` in `src/timeline/dataset.ts`). Leave `version`, `lastUpdated`, `window`, `recentThrough`, `months`, `gaps`, `collector`, `sourceIndexes`, `analysisExclusions`, and `context` unchanged. Do not modify any file in `timeline-data/objects/`, `timeline-data/source-indexes/`, or `timeline-data/source-objects/`.

Validation (record exact observed outputs in Progress):

- `npm run timeline:validate` → exits 0 and prints `Validated 2746 events across 12 months.`
- `npm run timeline:prepare && npx --no-install tsx scripts/timeline/cli.ts validate-public` → exits 0 and prints `bc4fd5d3dd696f76ffb741b1d4eccf5a0369b7a8c56c6edbf4105f46015b0866`.
- `npm run --silent timeline:export -- --date 2026-11-24 | jq '{keys: keys, hasUnavailableStar: (.events | any(.id == "event:21142227838"))}'` → exits 0 and prints `{"keys":["events","from","records","to"],"hasUnavailableStar":true}`.
- `npm run timeline:rebuild` → exits 0, prints `Rebuilt 2746 events from local evidence and retained facts.`, and `git status --short -- timeline-data` shows only `timeline-data/manifest.json` modified (no object/source churn, `lastUpdated` unchanged).

Acceptance: all 2,746 canonical events and the exact public projection digest are preserved; `timeline-data/manifest.json` validates cleanly as `storageVersion: 5` with no legacy keys.

### 3. Reconcile canonical documentation and specification

Edits:

- `README.md` (line 20): update `Storage version 4` to `Storage version 5`; remove `independent legacy evidence recovery` and the `Use npm run timeline:migrate once for a legacy dataset` instruction.
- `OPERATIONS.md`:
  - Update storage version references from version 4 to version 5.
  - Remove `timeline:migrate` and the migration paragraph in "REST collection".
  - Remove legacy recovery batch / `legacySources` / `legacyAttempts` / `legacyRecovery` descriptions from "Owner history settings", "History from 2021", "Original public evidence and offline analysis", "Inline context: details and repository cards", and "First publication and subsequent deployment".
  - Keep `kind: 'later-recovery'` in the `source-indexes` description as historical capture provenance from earlier recovered records, and keep all current rules for `TIMELINE_HISTORY_ENABLED`, `TIMELINE_HISTORY_FROM`, `timeline:export` (4 keys, no legacy status), `timeline:rebuild`, `timeline:context`, and `timeline:remove`.
- `LLM_GUIDE.md`:
  - Line 22: change `five keys: from, to, events, legacy and records` to `four keys: from, to, events and records`.
  - Remove line 51 (the paragraph describing the removed `legacy` key).
  - Keep `'later-recovery'` in line 38's list of `provenance` `kind` values.
- `.agent/specifications/personal-github-timeline.md`:
  - Update §4.1 to specify `storageVersion: 5` without `legacySources`, `legacyAttempts`, or `legacyRecovery`.
  - Update §4.2, §5.1, §5.3 (`timeline:export` returning 4 keys without legacy status; `timeline:rebuild` retaining accepted facts), §6.1, §7, and acceptance table rows A09, A10, and A15 so they reflect that the one-time legacy recovery and v1–v4 offline migrations are retired while immutable `later-recovery` captures and accepted historical rows remain preserved.

Documentation audit command (record output in Progress):

- `grep -rn -E 'legacySources|legacyAttempts|legacyRecovery|timeline:migrate|storageVersion: 4|Storage version 4|version 4 manifest|five keys:.*legacy' README.md OPERATIONS.md LLM_GUIDE.md .agent/specifications/personal-github-timeline.md scripts/ package.json` → must return zero matches (exit 1).

Acceptance: canonical documentation and specification accurately name `storageVersion: 5`, the 4-key `timeline:export` shape (`from`, `to`, `events`, `records`), and `kind: 'later-recovery'` historical capture provenance, with zero stale references to removed commands or fields.

## Risks

- **Accidental loss of the 21 capture-less historical events during `timeline:rebuild`:** Mitigated by Milestone 1 B2 (unit test with a capture-less event through `rebuild()`) and Milestone 2 real `npm run timeline:rebuild` verification confirming 2,746 events and zero object changes.
- **Unintended change to the published website projection:** Mitigated by comparing the observed post-change `validate-public` SHA-256 against the pre-change baseline `bc4fd5d3dd696f76ffb741b1d4eccf5a0369b7a8c56c6edbf4105f46015b0866`.
- **Silent loss of test coverage when deleting `storage-migration.test.ts`:** Mitigated by relocating the two non-migration behavioral tests (non-canonical monthly object preservation on window change; `collectorStateSchema` validation of `publicRetryAt`) into `snapshot-transactions.test.ts` and `rate-limits.test.ts`.
- **Workflow race with scheduled `publish.yml` (`08:17` `America/Sao_Paulo`):** If a scheduled `chore: update timeline data` commit lands on `origin/main` before the PR merges, re-apply the `manifest.json` field removal cleanly on top of `origin/main` rather than overwriting newer daily data.

## Progress

- [x] Planning on 2026-12-26 at `ecbafda`: inspected `recover-legacy.ts`, `snapshot-store.ts`, `source-store.ts`, `synchronize.ts`, `context.ts`, `analysis-export.ts`, `collector-state.ts`, `cli.ts`, `visibility.ts`, `persist-snapshot.sh`, `package.json`, `eslint.config.js`, `README.md`, `OPERATIONS.md`, `LLM_GUIDE.md`, `.agent/specifications/personal-github-timeline.md`, `timeline-data/manifest.json`, and all legacy/context/migration/evidence test files; verified baseline `validate-public` SHA-256 `bc4fd5d3dd696f76ffb741b1d4eccf5a0369b7a8c56c6edbf4105f46015b0866` and confirmed all 21 previously-`unavailable` events are non-detail types (`star`, `push`, `ref_created`, `ref_deleted`).
- [x] Maintainer approval of this ExecPlan (execution requested on 2026-12-26).
- [x] Milestone 1: Retired `scripts/timeline/recover-legacy.ts`, `legacySourcesSchema`, offline v1–v4 migration code (`migrateLegacy`, `migrateManifest`, `SnapshotStore.migrate`, `migrateCollectorState`, `timeline:migrate`), and v4 legacy fields (`legacySources`, `legacyAttempts`, `legacyRecovery`, `legacy` export key). Updated `SnapshotStore` to `storageVersion: 5` (rejecting older versions and extra legacy keys), updated `context.ts` to emit `kind: 'detail'`, kept `'later-recovery'` in `source-store.ts`, deleted obsolete legacy test files and `tests/fixtures/legacy-store.ts`, cleaned up `tests/fixtures/public-activity.ts`, and removed the two redundant `store.migrate()` calls in `tests/behavior/event-removal.test.ts`.
  - Red phase (`npx vitest run tests/behavior/snapshot-transactions.test.ts tests/behavior/source-evidence.test.ts tests/behavior/context-backfill.test.ts tests/behavior/rate-limits.test.ts`): 4 expected failures — B1 (`expected 4 to be 5`), B2 (`expected [ 'events', 'from', 'legacy', 'records', 'to' ]`), B3 (`expected true to be false` for `'legacySources' in snapshot.manifest`), B5 (`ENOENT` instead of usage error without `migrate`); B4 passed.
  - Green phase (`npm run lint && npm run dup:sensor && npm run typecheck && npm run test:unit`): exit 0 (`eslint` 0 errors, `SENSOR jscpd: PASS (0 findings)`, `vue-tsc` 0 errors, `vitest`: 33 test files / 183 tests passed).
- [x] Milestone 2: Upgraded `timeline-data/manifest.json` to `storageVersion: 5` removing `legacySources`, `legacyAttempts`, and `legacyRecovery` while keeping canonical 2-space indentation, key order, and `lastUpdated: "2026-12-26T03:23:37.087Z"`.
  - `npm run timeline:validate`: exit 0, `Validated 2746 events across 12 months.`
  - `npm run timeline:prepare && npx --no-install tsx scripts/timeline/cli.ts validate-public`: exit 0, `bc4fd5d3dd696f76ffb741b1d4eccf5a0369b7a8c56c6edbf4105f46015b0866`.
  - `npm run --silent timeline:export -- --date 2026-11-24 | jq ...`: exit 0, `{"keys":["events","from","records","to"],"hasUnavailableStar":true}`.
  - `npm run timeline:rebuild`: exit 0, `Rebuilt 2746 events from local evidence and retained facts.`; `git status --short -- timeline-data` showed only ` M timeline-data/manifest.json`.
- [x] Milestone 3: Reconciled `README.md`, `OPERATIONS.md`, `LLM_GUIDE.md`, and `.agent/specifications/personal-github-timeline.md` to `storageVersion: 5`, 4-key export shape, and historical `later-recovery` provenance.
  - Audit `grep -rn -E 'legacySources|legacyAttempts|legacyRecovery|timeline:migrate|storageVersion: 4|Storage version 4|version 4 manifest|five keys:.*legacy' ...`: exit 1 (0 matches).
- [x] Final validation and review (2026-12-26 on `refactor/retire-legacy-recovery`):
  - `eslint.config.js`, `.github/workflows`, `scripts/timeline/visibility.ts`, `scripts/timeline/persist-snapshot.sh`, `src/`, and `docs/` unchanged.
  - `npm run verify`: exit 0 (`eslint`, `SENSOR jscpd: PASS (0 findings)`, `vue-tsc`, `vitest` 33 files / 183 tests passed, `timeline:validate`, `docs:build`, Playwright 128 passed in 54.7s).
  - `npm run secret:sensor`: exit 0, `SENSOR gitleaks: PASS (0 findings)`.
  - `npm run timeline:validate`: exit 0, `Validated 2746 events across 12 months.`
  - `npm run timeline:prepare && npx --no-install tsx scripts/timeline/cli.ts validate-public`: exit 0, `bc4fd5d3dd696f76ffb741b1d4eccf5a0369b7a8c56c6edbf4105f46015b0866`.
  - `git diff --check` and `git diff --exit-code -- .github/workflows`: exit 0.
- [x] Post-review fixes (2026-12-26 on `refactor/retire-legacy-recovery`): scoped real projection filter locators to `.filters` in `tests/e2e/timeline-navigation.spec.ts` (`ba04462`, fixing strict-mode collision exposed by `origin/main` commit `5bc280d`), merged `origin/main` (`1fd17b8`) as `ce15c88`, reconciled `.agent/specifications/personal-github-timeline.md` §6.1 wording, and removed the conditional `if ('stderr' in failure)` guard in B5 (`tests/behavior/snapshot-transactions.test.ts`). Merged snapshot validated at `2786` events across 12 months with `validate-public` SHA-256 `41f1b642389f64c1fca3b9d57fa28c66b11d1993ba564957b23d0905917bd29b`.

## Validation

Executor obligations:

- Recheck each behavioral expectation (B1–B5 and Milestone 2/3 invariants) against the cited sources and maintainer decisions separately from checking whether tests pass.
- Verify that B1 rejects v4/v3 and extra legacy keys on v5, B2 proves a capture-less event survives `rebuild()` and `export()` omits `legacy`, and B3 proves `context.ts` emits `kind: 'detail'` (not `'later-recovery'`).
- Record each validation command, its observed exit status, and key output/evidence in `Progress`; report any coverage gap or unverified criterion before handoff.
- Confirm `eslint.config.js` did not gain any files in its pending refactor list and no lint/sensor rule was disabled or weakened.

Final validation — all must succeed (with Node 24 and `gitleaks` on `PATH`):

- `npm run verify` (exit 0: `eslint`, `jscpd` 0 findings, `typecheck`, unit tests, `timeline:validate`, `docs:build`, Playwright e2e)
- `npm run secret:sensor` (exit 0 and prints `SENSOR gitleaks: PASS (0 findings)`, never `UNAVAILABLE`)
- `npm run timeline:validate` (exit 0 and prints `Validated 2746 events across 12 months.`)
- `npm run timeline:prepare && npx --no-install tsx scripts/timeline/cli.ts validate-public` (exit 0 and prints `bc4fd5d3dd696f76ffb741b1d4eccf5a0369b7a8c56c6edbf4105f46015b0866`)
- `git diff --check` (exit 0)
- `git diff --exit-code -- .github/workflows` (exit 0)
