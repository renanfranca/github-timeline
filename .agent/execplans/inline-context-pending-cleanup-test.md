# Cover the cleanup of pending context outcomes

## Purpose and success

The canonical manifest's optional `context` object keeps two lists of retryable work: `pending` (logical events whose detail capture failed transiently) and `pendingRepositories` (repositories whose metadata refresh failed transiently or was prevented by the rate limit). Both are documented to drop entries that no active event references any more: `.agent/specifications/personal-github-timeline.md` (around line 157, "a key no longer referenced by any active event is dropped") and `OPERATIONS.md` line 50 ("one no longer referenced by any active event is dropped"). The rule for events comes from `.agent/execplans/timeline-inline-context.md` (milestone 2: "drops pending keys of inactive events").

No test exercises either rule today: the only removal test in `tests/behavior/inline-context.test.ts` ("removes an event detail and an otherwise unreferenced repository…", around line 172) checks public files and analysis output, not the manifest's `context`. A change to `nextContext()` could silently break both rules and make the documentation false.

Success: one behavioral test documents both rules, fails when either rule is disabled, and passes on the current code. No production code changes.

## Context and limits

- Work continues on the existing branch `feat/timeline-inline-context`, which already tracks `origin`. Do not create a new branch.
- The rules live in `nextContext()` in `scripts/timeline/adapters/snapshot-store.ts` (around lines 536 to 569): `for (const key of [...pending]) if (unavailable[key] !== undefined || !activeKeys.has(key)) pending.delete(key)` and `for (const key of [...pendingRepositories]) if (!activeRepositories.has(key)) pendingRepositories.delete(key)`. `SnapshotStore.remove(id)` calls `update({ removeId })`, so a removal runs `nextContext()` with the remaining active events.
- Public observation points: `store.update({ events, context: { pending, pendingRepositories } })` records pending work, `store.remove(id)` removes an event, and the returned `Snapshot`'s `manifest.context` (or `store.recover().manifest.context`) shows the result. Hashes come from the exported `logicalHash` (`scripts/timeline/known-events.ts`) and `repositoryHash` (`scripts/timeline/context.ts`). The test file already uses `temporaryStore()` and `opening(overrides)`, whose default event is a `pr_opened` in repository 42 `example/project`.
- Limits: change only `tests/behavior/inline-context.test.ts` and this plan. Do not change production code, documentation or `timeline-data/`. If the test reveals that a rule does not hold, stop and report instead of changing production code.

## Milestones

### 1. Add the cleanup test

Add, next to the existing removal test, `it('drops pending detail and repository work that no active event references after a removal, keeping the rest')`.

Scenario (context, action, result):

- Context: through `store.update`, accept two events of detail types in different repositories: A, `opening({ id: 'repo:43:pr_opened:1', resource: { number: 1 }, repository: { id: 43, name: 'example/other' }, url: 'https://github.com/example/other/pull/1', sourceRefs: [{ source: 'rest-search', id: 'pr_opened:other:1' }] })` (the same shape the removal test uses), and B, the default `opening()` in repository 42. Record `context: { pending: [logicalHash(A.id), logicalHash(B.id)], pendingRepositories: [repositoryHash(A.repository), repositoryHash(B.repository)] }`. First assert that the manifest holds both entries in each list, so the starting state is proven rather than assumed.
- Action: `store.remove(A.id)`.
- Result: `manifest.context.pending` equals `[logicalHash(B.id)]` and `manifest.context.pendingRepositories` equals `[repositoryHash(B.repository)]`.

Why this discriminates: keeping B and repository 42 active separates "drop only what lost its last reference" from "clear everything on removal", and a broken rule leaves A's or repository 43's hash in place.

Mutation check (do not commit it): temporarily disable the event rule (remove the `!activeKeys.has(key)` condition), run the test, and observe it fail on `pending`; restore it. Do the same for the repository rule (comment out the `activeRepositories` loop) and observe it fail on `pendingRepositories`; restore it. Confirm with `git diff --exit-code -- scripts` that production code is unchanged afterwards.

Validation: `npx vitest run tests/behavior/inline-context.test.ts -t "drops pending detail and repository work"` passes on the current code, and fails under each mutation.

Acceptance: the test passes, each mutation makes it fail with the matching assertion, and no production file differs from `HEAD`.

## Progress

- [x] Planning research on `f6d0082`: read `nextContext()`, `SnapshotStore.remove`, the existing removal test and helpers, and confirmed that no test asserts the manifest's `context` after a removal.
- [x] Maintainer approved this plan on 2026-12-22, continuing on `feat/timeline-inline-context`.
- [x] Milestone 1 (2026-12-23): added `it('drops pending detail and repository work that no active event references after a removal, keeping the rest')` in `tests/behavior/inline-context.test.ts`, next to the removal test. Besides the returned snapshot, it also asserts `store.recover().manifest.context` so the result is proven persisted. Imports `logicalHash` and `repositoryHash`. Evidence:
  - Current code: `npx vitest run tests/behavior/inline-context.test.ts` passed, 18 of 18.
  - Mutation 1 (removed `|| !activeKeys.has(key)` from the `pending` loop): `-t "drops pending detail and repository work"` failed at line 212, the `pending` assertion (`expected [ …(2) ] to deeply equal [ Array(1) ]`). Restored.
  - Mutation 2 (commented out the `activeRepositories` loop): failed at line 213, the `pendingRepositories` assertion, same message. Restored.
  - `git diff --exit-code -- scripts` exited 0 after both mutations.
  - Documentation recheck: the specification sentence and `OPERATIONS.md` line 50 state only the `pendingRepositories` rule, which the test matches. The `pending` event rule is not stated in either document; its source is `.agent/execplans/timeline-inline-context.md` milestone 2. Documentation stays unchanged, as this plan's limits require.
- [x] Final validation (2026-12-23): `npm run lint`, `npm run typecheck`, `npm run test:unit` (12 files, 113 tests), `git diff --check` and `git diff --exit-code f6d0082 -- scripts src docs timeline-data OPERATIONS.md .agent/specifications` all exited 0. In this shell `npx` and `npm` were only available after prepending `~/.nvm/versions/node/v24.22.3/bin` to `PATH`.

## Validation

Executor obligations before delivery:

- Recheck the expectation against the two documentation sentences cited above, separately from whether the test passes.
- Record in Progress the command and observed result for the passing run and for each mutation (which assertion failed).

Final validation, all must exit 0:

- `npm run lint`
- `npm run typecheck`
- `npm run test:unit`
- `git diff --check`
- `git diff --exit-code f6d0082 -- scripts src docs timeline-data OPERATIONS.md .agent/specifications` (only the test file and this plan change)
