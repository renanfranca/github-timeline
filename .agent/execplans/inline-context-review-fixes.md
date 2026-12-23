# Apply the inline context review fixes

## Purpose and success

The inline context feature (`.agent/execplans/timeline-inline-context.md`, commit `0564836` on branch `feat/timeline-inline-context`) passed review with four findings. This plan fixes all of them without changing any other behavior:

1. A repository metadata request that fails transiently during daily synchronization is never retried. Section 6.2 of `.agent/specifications/timeline-inline-context.md` says the missing capture "is recorded as pending and retried by later synchronizations". After this work, a failed or skipped repository refresh is persisted as pending and the next synchronization retries it, even when no new activity touches that repository.
2. While a row's detail text loads or after it fails, the detail region is announced as "PR description" ("Descrição do PR") for every kind of row. After this work, the region's accessible name matches the row's kind from the start, for example "Commit message" on a commit row.
3. `captureContext` keeps a `refresh` flag that is set and never read. It is removed.
4. `scripts/timeline/recover-legacy.ts` aliases `resourcePath` as `pathFor`. The alias is removed and `resourcePath` is called directly. Its own `matches()` function stays: legacy recovery accepts records without `body`, which `resourceRecord` in `scripts/timeline/context.ts` deliberately rejects, so merging them would change behavior.

Success means `npm run verify` exits 0, the two new behavioral checks below fail before the fix and pass after it, and the committed dataset in `timeline-data/` is unchanged.

## Context and limits

- Work continues on the existing branch `feat/timeline-inline-context`, which already tracks `origin`. These fixes belong to the same feature and the same future pull request: do not create a new branch from `main`.
- Relevant code:
  - `scripts/timeline/context.ts`: `captureContext` (around lines 236 to 322) selects events and repositories, requests each repository anonymously first, then event detail with credentials, and counts outcomes. Repository outcomes are `refreshed`, `unavailable` or `pending`; today `pending` is only counted (line 286), and repositories skipped because the rate limit stopped the loop (line 270) are counted as pending by `repositoryCount` but also never stored.
  - `scripts/timeline/adapters/snapshot-store.ts`: `storageSchema.context` (around line 76), the `Update.context` type (around line 220) and `nextContext()` (around line 533), which merges context outcomes, moves event keys on logical ID change and drops pending keys of inactive events.
  - `scripts/timeline/synchronize.ts` (around lines 352 to 364): builds the context selection from new events, pending events, and repositories of the days the lanes settled (`consultedDays`).
  - `docs/components/TimelineEvent.vue` lines 41 to 46: `detailLabel` falls back to `copy.detailKinds.pr` when no detail is loaded; the section at line 144 uses it as `aria-label`.
  - `scripts/timeline/context.ts` lines 50 to 54: `kindOf(event)` maps an event type to a `DetailKind`. `DetailKind` and `detailKinds` live in `src/timeline/dataset.ts` (around line 64), which both the scripts and the browser already import.
  - `scripts/timeline/recover-legacy.ts` line 12 (`const pathFor = resourcePath`) and its uses at lines 82, 89 and 96.
- Tests: `tests/behavior/inline-context.test.ts` already has `syncClient(state, calls)` and the synchronization tests "captures a new PR description during synchronization…" and "records a transient detail failure as pending…" (around lines 420 to 490); reuse that harness. Browser tests live in `tests/e2e/timeline-inline-context.spec.ts`; the C03 test (around line 104) already routes `**/data/details/2026/2026-11.json` to fail.
- Limits: do not change public data files, the public version, event facts, the request policy (anonymous repository check before any authenticated request), or the backfill exit codes. Do not touch `timeline-data/`. Manifests that have no pending repository MUST keep their current bytes.

## Decisions

- **Persist pending repositories in the canonical manifest.** Add an optional `pendingRepositories` array of repository hashes (the existing `repositoryHash`, SHA-256 of the numeric ID when known, otherwise the lowercased name) inside the optional `context` object. It is written only when non-empty, so existing manifests and every current test fixture stay byte-identical. Alternative considered: at each synchronization, also refresh every referenced repository that has no metadata. Rejected because it never retries a repository whose metadata exists but whose latest refresh failed, and because before the backfill runs it would refresh all 26 repositories every day. Consequence: the canonical storage contract gains one optional field, documented in the main specification and `OPERATIONS.md`. Recovery: reverting the commit leaves manifests with the field unreadable by the old strict schema only if a pending repository was recorded; removing the field by hand restores them.
- **Derive the detail kind from the event type in shared code.** Move `kindOf` into `src/timeline/dataset.ts` as an exported `detailKindOf(type)` and use it in both `context.ts` and `TimelineEvent.vue`, so the label and the published `kind` cannot drift.

## Milestones

### 1. Retry pending repository refreshes

Behavior: a repository refresh that fails transiently, or that the rate limit prevents, during synchronization is recorded as pending and retried by the next synchronization regardless of which days that run settles. A successful refresh or an established unavailability clears it. A pending repository that no active event references any more is dropped, as pending events already are.

Edits:

- `scripts/timeline/adapters/snapshot-store.ts`: add `pendingRepositories: z.array(digestSchema).refine(unique).optional()` to the `context` schema; add `pendingRepositories?: string[]` and `settledRepositories?: string[]` to `Update.context`; in `nextContext()`, start from the old set, add `update.context.pendingRepositories`, remove `update.context.settledRepositories`, drop keys that are not the `repositoryHash` of an active event's repository, and emit the field sorted only when non-empty. Keep the early `return undefined` when there is no old context and no update.
- `scripts/timeline/context.ts`:
  - remove the `refresh` flag (finding 3; see milestone 3);
  - when a repository is refreshed or established unavailable, persist its hash in `settledRepositories` (this applies to the backfill too, so a backfill refresh clears a pending repository);
  - when `selection.recordPending` is true, persist in `pendingRepositories` the hashes of every selected repository whose outcome is `pending` or that the loop never reached, in the same final `persist` that records pending events.
- `scripts/timeline/synchronize.ts`: add to the repository selection the repositories of `snapshot.events` whose `repositoryHash` is in `snapshot.manifest.context?.pendingRepositories`, deduplicated with the settled-day repositories by `repositoryKey`.

Planned checks, added to `tests/behavior/inline-context.test.ts` through `synchronize()` and the public files, reusing `syncClient`:

- R1, failure then retry without new activity. Context: first synchronization on 2026-12-20 accepts the PR opening of `example/project`, and `/repos/example/project` answers 500. Expected: `failed` is false, `context.repositories.pending` is 1, `manifest.context.pendingRepositories` has one entry, and the event itself is published. Then a second synchronization at a later time in which the events lane fails (`/users/renanfranca/events/public` answers 500, so no day is settled and `consultedDays` is empty) while the repository answers 200. Expected: the call list contains `/repos/example/project`, `context.repositories.refreshed` is 1, `pendingRepositories` is absent from the manifest, and `repositories.json` shows the repository with `collectedAt` equal to the second run's time. This is discriminating: without the fix, the second run selects no repository and makes no repository request, because its lane settled no day.
- R2, rate limit before the repository. Context: a synchronization where the client is already rate limited when context capture starts (reuse the rate limit setup of the C11 test). Expected: no repository request, and its hash is recorded in `pendingRepositories`.
- R3, unavailable clears pending. Context: a pending repository, then a synchronization where it answers 404. Expected: `pendingRepositories` absent, `context.repositories` holds its unavailability time, and the card is in the unavailable form.
- Existing manifests stay unchanged: the existing C11 assertion of a byte-identical file tree and the "records a transient detail failure as pending…" test must still pass unchanged.

Documentation: `.agent/specifications/personal-github-timeline.md` (the `context: { pending, unavailable, repositories }` sentence around line 157) and `OPERATIONS.md` line 50 name the new optional `pendingRepositories` field and when it is written and cleared. `OPERATIONS.md` line 69 states that synchronization also retries repositories whose refresh is pending.

Validation: `npx vitest run tests/behavior/inline-context.test.ts` first fails on R1 and R2, then passes; then `npm run test:unit` and `npm run typecheck`.

Acceptance: R1, R2 and R3 pass; no existing unit test needed a changed expectation.

### 2. Name the detail region by its kind before loading

Behavior: the detail region's accessible name is the label of the row's kind from the moment it opens. A review comment keeps showing `path:line` once loaded, as today.

Edits:

- `src/timeline/dataset.ts`: export `detailKindOf(type: TimelineEvent['type']): DetailKind`, moved from `kindOf` in `scripts/timeline/context.ts`, which then imports it.
- `docs/components/TimelineEvent.vue`: in `detailLabel`, when no value is loaded, return `copy.value.detailKinds[detailKindOf(props.event.type)]`.

Planned check, in `tests/e2e/timeline-inline-context.spec.ts` (extend the C03 test or add one beside it), in both locales: open the details of a commit row whose detail file request fails. Expected: `page.getByRole('region', { name: 'Commit message' })` (pt: `Mensagem do commit`) is visible while the error and Retry show, and no region named "PR description" exists. This fails today because the region is named "PR description". If the fixture month whose request fails has no commit row with details, add one to that fixture rather than choosing a PR row, because a PR row cannot tell the old and new behavior apart.

Validation: `npx playwright test tests/e2e/timeline-inline-context.spec.ts` first fails on the new assertion, then passes.

Acceptance: the region is named after the row's kind while loading and after an error, and the C08 review comment label `src/app.ts:12` still shows once loaded.

### 3. Remove dead code

Edits:

- `scripts/timeline/context.ts`: delete the `refresh` property from the repository entry type and initializer, and turn `entry(repository).refresh = true` into a plain `entry(repository)` call so selected repositories are still registered.
- `scripts/timeline/recover-legacy.ts`: delete `const pathFor = resourcePath` and call `resourcePath` at its three uses. Keep `matches()`.

Validation: `npm run lint`, `npm run typecheck` and `npm run test:unit` pass with no test changes.

Acceptance: `grep -n "refresh:" scripts/timeline/context.ts` and `grep -n "pathFor" scripts/timeline/recover-legacy.ts` print nothing.

## Progress

- [x] Planning research on `0564836`: read `context.ts`, the storage `context` merge, the synchronization selection, `TimelineEvent.vue`, `recover-legacy.ts`, the existing synchronization tests and the documentation of the `context` field. Confirmed that the real manifest has no `context` field yet, so the optional new key changes no committed bytes.
- [x] Maintainer approved this plan on 2026-12-22, including the optional `pendingRepositories` field and continuing on `feat/timeline-inline-context`.
- [x] Milestone 1: retry pending repository refreshes. Tests in `tests/behavior/inline-context.test.ts`:
  - R1 "records a failed repository refresh as pending and retries it in a later synchronization that settles no day", R2 "records a repository the rate limit kept from being refreshed as pending without requesting it" and R3 "clears a pending repository once it is established unavailable and publishes the unavailable card". Before the fix, `npx vitest run tests/behavior/inline-context.test.ts` failed all three (R1 and R2 on the absent `pendingRepositories`, R3 with `repositories.unavailable` 0 instead of 1); after it, 17 of 17 pass, `npm run test:unit` passes 112 of 112 with no existing expectation changed, and `npm run typecheck` passes.
  - Deviation from the planned checks: the plan's R1 used a PR opening and only failed the events lane. That was not discriminating: the search lane still settles days, and a PR row's pending detail brings its repository back into the selection anyway, so R3 passed before the fix. The tests use a branch creation (no detail) and fail both the events and search lanes in the second run, on the next civil day.
  - Only a repository already recorded as pending sends `settledRepositories`, so a refresh never creates a `context` object in a manifest that had none.
- [x] Milestone 2: name the detail region by its kind. Test "names the detail region after the row kind while its details fail in en/pt" in `tests/e2e/timeline-inline-context.spec.ts`, with a commit row that only this test adds to the November fixture. Before the fix, `npx playwright test tests/e2e/timeline-inline-context.spec.ts -g "names the detail region"` failed in all four runs (desktop and mobile, both locales) because no region named "Commit message"/"Mensagem do commit" existed; after the fix and `npm run docs:build`, the whole spec passes 30 of 30, including the C08 `src/app.ts:12` label. Note: the end to end tests serve the built site through `docs:preview`, so `npm run docs:build` must run before them.
- [x] Milestone 3: remove dead code. The `refresh` flag left `captureContext` together with milestone 1; `pathFor` is gone and `matches()` is kept. Both acceptance greps print nothing; `npm run lint`, `npm run typecheck` and `npm run test:unit` (112 of 112) pass with no test change for this milestone.
- [x] Final validation on 2026-12-22: `npm run verify` exited 0 (lint, typecheck, 112 unit tests, `timeline:validate`, docs build, 128 end to end tests); `git diff --check` exited 0; `git diff --exit-code 0564836 -- timeline-data .github/workflows` exited 0. Rechecked against Sections 6.2 and 6.4 of the inline context specification: a retried repository still goes through the anonymous repository request first, and an established unavailability is not kept pending. Not covered by a dedicated test: dropping a pending repository that no active event references any more (implemented in `nextContext()` alongside the existing rule for pending events).

## Validation

Executor obligations before delivery:

- Recheck each expectation against Section 6.2 of `.agent/specifications/timeline-inline-context.md` and the request policy in Section 6.4, separately from whether the tests pass.
- Record in Progress, for R1, R2, R3 and the region name check: the command, the observed failure before the fix, and the passing result after it, with the test name.
- Record any criterion left unverified instead of presenting it as done.

Final validation, all must exit 0:

- `npm run verify`
- `git diff --check`
- `git diff --exit-code 0564836 -- timeline-data .github/workflows` (the committed dataset and workflows are untouched)
