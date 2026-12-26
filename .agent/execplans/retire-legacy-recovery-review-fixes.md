# Apply post-review fixes for legacy recovery retirement

## Purpose and success

The review of `refactor/retire-legacy-recovery` (`bc82eb6`) confirmed that the legacy recovery retirement and `storageVersion: 5` upgrade match `.agent/execplans/retire-legacy-recovery.md`, with three small post-review items left before opening a pull request:

1. Synchronize `refactor/retire-legacy-recovery` with `origin/main`, which advanced from `ecbafda` to `1fd17b8` (`chore: update timeline data`, adding `2026-12-25` and +40 events for 2,786 total events), and validate the combined `storageVersion: 5` dataset.
2. Reconcile `.agent/specifications/personal-github-timeline.md` §6.1 (line 257), which still describes legacy evidence recovery in the present tense.
3. Remove the conditional `if ('stderr' in failure)` guard in the B5 CLI test (`tests/behavior/snapshot-transactions.test.ts`, lines 125–131) so both `stderr` assertions execute unconditionally.

Observable success:

- `refactor/retire-legacy-recovery` contains `origin/main` cleanly merged (no rebase, no force-push), and `timeline-data/manifest.json` has `storageVersion: 5`, includes `origin/main`'s latest daily data (`window.through: "2026-12-25"` and 2,786 events as of `1fd17b8`, or newer if another scheduled sync ran), and has zero `legacySources`, `legacyAttempts`, or `legacyRecovery` keys.
- `npm run timeline:validate` exits 0 and validates all merged events across 12 months (`Validated 2786 events across 12 months.` as of `1fd17b8`).
- `npm run timeline:rebuild` exits 0 on the merged snapshot without modifying any object or manifest bytes (`git diff -- timeline-data` empty after rebuild).
- `npm run timeline:prepare && npx --no-install tsx scripts/timeline/cli.ts validate-public` exits 0 and prints the public manifest SHA-256 for the combined dataset.
- `npm run --silent timeline:export -- --date 2026-11-24` returns keys `["events","from","records","to"]` (no `legacy` key) and preserves capture-less event `event:21142227838`.
- `.agent/specifications/personal-github-timeline.md` §6.1 describes `later-recovery` captures as immutable historical captures retained from the retired legacy recovery.
- `tests/behavior/snapshot-transactions.test.ts` unconditionally asserts `code: 1`, the usage string in `stderr`, and the absence of `migrate` in `stderr`.
- `npm run verify` and `npm run secret:sensor` (`SENSOR gitleaks: PASS (0 findings)`) both exit 0.

## Context and limits

- Repository root: `/home/renanfranca/projects/github-timeline`.
- Current branch: `refactor/retire-legacy-recovery` at `bc82eb6`, already pushed to `origin/refactor/retire-legacy-recovery`. Per `create-git-branch`, reuse this existing branch because it is away from `main` and directly belongs to this same task; do NOT create a nested branch and do NOT rebase or force-push.
- Starting worktree state at planning: clean except this plan file (`.agent/execplans/retire-legacy-recovery-review-fixes.md`).
- Read-only baseline observations captured during planning on 2026-12-26:
  - `origin/main` is at `1fd17b8` (`chore: update timeline data`), 1 commit ahead of local `main` (`ecbafda`), adding `2026-12-25` (+40 events in `2026-12`, total 2,786 events across 12 months, 64 files changed).
  - `git merge-tree --write-tree origin/main HEAD` produced tree `f102e14e` with zero conflicts; the merged `timeline-data/manifest.json` had `storageVersion: 5`, `lastUpdated: "2026-12-26T11:07:10.108Z"`, `window.through: "2026-12-25"`, 2,786 events, and top-level keys `['analysisExclusions', 'collector', 'context', 'gaps', 'lastUpdated', 'months', 'recentThrough', 'sourceIndexes', 'storageVersion', 'version', 'window']` (no legacy keys).
  - `.agent/specifications/personal-github-timeline.md:257` currently contains: `Later recovery of legacy evidence records the actual capture time and never claims a later observation was the lost historical payload.`
  - `tests/behavior/snapshot-transactions.test.ts:125-131` currently wraps both `stderr` assertions inside `if ('stderr' in failure)`.
- Environment: prepend `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$HOME/.local/bin:$PATH"` when running `npm`, `npx`, `gh`, or `gitleaks`.
- Sensor rules (`AGENTS.md`):
  - Run `npm run verify` and `npm run secret:sensor` before calling work done; `secret:sensor` must report `SENSOR gitleaks: PASS (0 findings)`, never `UNAVAILABLE`.
  - Never disable an ESLint/sensor rule, lower a severity, raise a threshold, narrow a scan path, add a suppression, or add a file to the pending refactor list in `eslint.config.js`.
- Unchanged: `.github/workflows/`, `scripts/timeline/`, `src/`, `docs/`, `eslint.config.js`, `package.json`.

## Decisions

- **Reuse `refactor/retire-legacy-recovery` and incorporate `origin/main` via a separate `--no-ff` merge commit rather than rebasing or creating a new branch.**
  - Alternatives considered: (a) rebase `refactor/retire-legacy-recovery` onto `origin/main` (requires force-pushing an already-pushed branch); (b) branch off `refactor/retire-legacy-recovery` into a second PR branch.
  - Rationale: `refactor/retire-legacy-recovery` is already pushed to `origin` and is the PR branch for this task; force-pushing is prohibited and a nested branch would split one PR across two branches. Using `git merge --no-commit --no-ff origin/main`, validating before committing the clean merge (`git commit --no-edit`), and placing the spec/test/plan edits in a dedicated follow-up commit keeps merge history clean and reviewable.
  - Consequence: `refactor/retire-legacy-recovery` gains two clean commits (the validated merge of `origin/main` and the post-review fixes commit) and pushes with plain `git push`.

## Milestones

### 1. Merge `origin/main` into `refactor/retire-legacy-recovery` and validate the combined v5 snapshot

Behavioral expectation **A1 — Combined `storageVersion: 5` dataset preserves daily sync data and v5 invariants** (sources: `origin/main` commit `1fd17b8`, `.agent/execplans/retire-legacy-recovery.md` Milestone 2):

- Context/Action: run `git fetch origin`, inspect `git log --oneline HEAD..origin/main`, run `git merge --no-commit --no-ff origin/main`, verify the staged `timeline-data/manifest.json` structure, and exercise `timeline:validate`, `timeline:rebuild`, `timeline:prepare` + `validate-public`, `timeline:export`, `verify`, and `secret:sensor`.
- Expected:
  - `timeline-data/manifest.json` has `storageVersion: 5`, no `legacySources`, `legacyAttempts`, or `legacyRecovery` keys, and keeps `origin/main`'s latest `lastUpdated`, `window.through`, `recentThrough`, `months`, `collector`, `sourceIndexes`, and `context` (`2026-12-25` and 2,786 events at `1fd17b8`).
  - `npm run timeline:validate` exits 0 and prints `Validated <N> events across 12 months.` (`N = 2786` at `1fd17b8`).
  - `npm run timeline:rebuild` exits 0, prints `Rebuilt <N> events from local evidence and retained facts.`, and leaves `git diff -- timeline-data` (unstaged working-tree diff against the staged merge index) completely empty.
  - `npm run timeline:prepare && npx --no-install tsx scripts/timeline/cli.ts validate-public` exits 0 and prints the new public manifest SHA-256.
  - `npm run --silent timeline:export -- --date 2026-11-24 | jq '{keys: keys, hasUnavailableStar: (.events | any(.id == "event:21142227838"))}'` exits 0 and prints `{"keys":["events","from","records","to"],"hasUnavailableStar":true}`.
  - `npm run verify` and `npm run secret:sensor` exit 0 (`SENSOR gitleaks: PASS (0 findings)`).

Concrete procedure:

1. Run `git fetch origin && git log --oneline HEAD..origin/main`.
2. Run `git merge --no-commit --no-ff origin/main`. If a merge conflict occurs in `timeline-data/manifest.json` (for example, if another scheduled daily sync landed on `origin/main`), keep `origin/main`'s newer data fields (`lastUpdated`, `window`, `recentThrough`, `months`, `collector`, `sourceIndexes`, `context`) while setting `storageVersion: 5` and omitting `legacySources`, `legacyAttempts`, and `legacyRecovery` with canonical 2-space JSON formatting and trailing newline, then `git add timeline-data/manifest.json`.
3. Verify `timeline-data/manifest.json` contains `storageVersion: 5` and zero matches for `legacySources|legacyAttempts|legacyRecovery`.
4. Run the validation commands below and record exact outputs in `Progress` after the merge commit.
5. Confirm `git diff --cached --name-only` contains only files from the `origin/main` merge (not `.agent/execplans/retire-legacy-recovery-review-fixes.md`), then run `git commit --no-edit` to finalize the clean merge commit.

Validation commands:

- `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$HOME/.local/bin:$PATH" && npm run timeline:validate && npm run timeline:rebuild && git diff --exit-code -- timeline-data`
- `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$HOME/.local/bin:$PATH" && npm run timeline:prepare && npx --no-install tsx scripts/timeline/cli.ts validate-public`
- `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$HOME/.local/bin:$PATH" && npm run --silent timeline:export -- --date 2026-11-24 | jq '{keys: keys, hasUnavailableStar: (.events | any(.id == "event:21142227838"))}'`
- `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$HOME/.local/bin:$PATH" && npm run verify && npm run secret:sensor`

Acceptance: clean merge commit created on `refactor/retire-legacy-recovery` with all sensors green on the merged `storageVersion: 5` snapshot and zero unexpected diffs in `timeline-data/` or `.github/workflows/`.

### 2. Reconcile specification §6.1, harden test B5, and update ExecPlan progress

Behavioral expectations:

- **A2 — Specification §6.1 states immutable historical `later-recovery` provenance** (sources: `.agent/execplans/retire-legacy-recovery.md` line 161; `.agent/specifications/personal-github-timeline.md` §6.1 line 257):
  - Context/Action: edit `.agent/specifications/personal-github-timeline.md` line 257, replacing `Later recovery of legacy evidence records the actual capture time and never claims a later observation was the lost historical payload.` with `Historical \`later-recovery\` captures retained from the retired legacy recovery keep their actual capture time and never claim a later observation was the lost historical payload.`
  - Expected: `grep -n 'Later recovery of legacy evidence' .agent/specifications/personal-github-timeline.md` returns zero matches (exit 1), and §6.1 aligns with §4.1, §4.2, §5.1, §5.3, §7, A09, A10, and A15.
- **A3 — Test B5 asserts `code: 1` and both `stderr` conditions unconditionally** (sources: `.agent/execplans/retire-legacy-recovery.md` Milestone 1 B5; `scripts/timeline/cli.ts` line 84):
  - Context/Action: edit `tests/behavior/snapshot-transactions.test.ts` lines 125–131 to remove `if ('stderr' in failure)` and assert unconditionally:
    ```ts
    expect(failure).toMatchObject({
      code: 1,
      stderr: expect.stringContaining('Expected validate, validate-public, prepare, query, import, sync, context, export, rebuild, or remove'),
    })
    expect(failure.stderr).not.toContain('migrate')
    ```
  - Proof check: without the `if` guard, an error object missing `stderr` or carrying an unexpected `stderr` cannot pass silently; the test only passes when exit code is `1`, `stderr` contains the exact valid command list, and `stderr` does not contain `migrate`.
  - Expected: `npx vitest run tests/behavior/snapshot-transactions.test.ts` exits 0 with all 4 tests passing, and `npm run lint && npm run typecheck` exits 0.

File-level edits:

- `.agent/specifications/personal-github-timeline.md` (line 257): update the §6.1 sentence as specified in A2.
- `tests/behavior/snapshot-transactions.test.ts` (lines 125–131): remove `if ('stderr' in failure)` and apply the unconditional assertions from A3.
- `.agent/execplans/retire-legacy-recovery.md` (`Progress`): append a concise post-review entry noting the merge of `origin/main`, the §6.1 reconciliation, the B5 test hardening, and the new observed `timeline:validate` event count and `validate-public` SHA-256.
- `.agent/execplans/retire-legacy-recovery-review-fixes.md` (`Progress`): check off completed milestones and record observed commands, exit statuses, and outputs before the final commit.

Validation commands:

- `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$HOME/.local/bin:$PATH" && npx vitest run tests/behavior/snapshot-transactions.test.ts`
- `grep -n 'Later recovery of legacy evidence' .agent/specifications/personal-github-timeline.md` (expected: exit 1, zero matches)
- Full final validation commands listed in `## Validation`.

Acceptance: A2 and A3 pass, full final validation passes, and the non-merge edits (`.agent/specifications/personal-github-timeline.md`, `tests/behavior/snapshot-transactions.test.ts`, `.agent/execplans/retire-legacy-recovery.md`, `.agent/execplans/retire-legacy-recovery-review-fixes.md`) are committed cleanly via `commit-the-changes` (without AI attribution) and pushed to `origin/refactor/retire-legacy-recovery` with `git push`.

## Risks

- **Another scheduled `publish.yml` run lands on `origin/main` before execution:** Mitigated by running `git fetch origin` first, inspecting `HEAD..origin/main`, and resolving any `timeline-data/manifest.json` conflict by preserving `origin/main`'s newer data while keeping `storageVersion: 5` and omitting all three v4 legacy keys.
- **Accidental inclusion of the untracked ExecPlan file in the merge commit:** Mitigated by checking `git diff --cached --name-only` before `git commit --no-edit` in Milestone 1 so the merge commit contains only the merge from `origin/main`.
- **Silent drift in `.github/workflows/` or `eslint.config.js`:** Mitigated by running `git diff --exit-code origin/main -- .github/workflows eslint.config.js` during final validation.

## Progress

- [x] Planning on 2026-12-26 on `refactor/retire-legacy-recovery` (`bc82eb6`): verified clean worktree, verified `origin/main` at `1fd17b8` (+40 events for `2026-12-25`, 2,786 total), verified conflict-free `git merge-tree --write-tree origin/main HEAD` (`f102e14e`) with `storageVersion: 5` and no legacy keys, and inspected `.agent/specifications/personal-github-timeline.md:257`, `tests/behavior/snapshot-transactions.test.ts:120-133`, `scripts/timeline/cli.ts:84`, and `eslint.config.js`.
- [x] Maintainer approval of this ExecPlan (execution requested on 2026-12-26).
- [x] Pre-merge e2e selector fix (`ba04462`): `origin/main` (`1fd17b8`) ingested real commit `5bc280d` (`test: check the period legacy recovery sends to Search and correct two notes`), exposing a Playwright strict-mode collision on global `getByLabel('Period')` in `tests/e2e/timeline-navigation.spec.ts`. Because `<label>` wraps `<select>`, `{ exact: true }` could not match `period`. Scoping `search`, `period`, `type`, and `disclosure` to `page.locator('.filters')` resolved all 16 tests in `timeline-navigation.spec.ts`; `npm run verify` (128/128 Playwright) and `npm run secret:sensor` (`SENSOR gitleaks: PASS (0 findings)`) exited 0 before committing `ba04462`.
- [x] Milestone 1: Merged `origin/main` (`1fd17b8`) cleanly with `--no-ff` as `ce15c88` (64 files, zero conflicts, untracked plan excluded). `timeline-data/manifest.json` has `storageVersion: 5`, `window.through: "2026-12-25"`, `lastUpdated: "2026-12-26T11:07:10.108Z"`, 2,786 events, and zero legacy keys.
  - `npm run timeline:validate`: exit 0, `Validated 2786 events across 12 months.`
  - `npm run timeline:rebuild && git diff --exit-code -- timeline-data`: exit 0, `Rebuilt 2786 events from local evidence and retained facts.`
  - `npm run timeline:prepare && npx --no-install tsx scripts/timeline/cli.ts validate-public`: exit 0, `41f1b642389f64c1fca3b9d57fa28c66b11d1993ba564957b23d0905917bd29b`.
  - `npm run --silent timeline:export -- --date 2026-11-24 | jq ...`: exit 0, `{"keys":["events","from","records","to"],"hasUnavailableStar":true}`.
  - `npm run verify`: exit 0 (`eslint`, `SENSOR jscpd: PASS (0 findings)`, `vue-tsc`, `vitest` 33 files / 183 tests passed, `timeline:validate`, `docs:build`, Playwright 128 passed in 1.4m).
  - `npm run secret:sensor`: exit 0, `SENSOR gitleaks: PASS (0 findings)`.
- [x] Milestone 2: Updated `.agent/specifications/personal-github-timeline.md` §6.1 line 257 to describe historical `later-recovery` captures in past/retained terms and removed the `if ('stderr' in failure)` guard in `tests/behavior/snapshot-transactions.test.ts` B5 so `code: 1`, the exact command list in `stderr`, and absence of `migrate` are asserted unconditionally.
  - `npx vitest run tests/behavior/snapshot-transactions.test.ts`: exit 0 (7/7 tests passed; the test file has 7 tests rather than 4).
  - `grep -n 'Later recovery of legacy evidence' .agent/specifications/personal-github-timeline.md`: exit 1 (0 matches).
  - Final validation on `65ed7ff`:
    - `npm run verify`: exit 0 (`eslint`, `SENSOR jscpd: PASS (0 findings)`, `vue-tsc`, `vitest` 33 files / 183 tests passed, `timeline:validate`, `docs:build`, Playwright 128 passed in 1.3m).
    - `npm run secret:sensor`: exit 0, `SENSOR gitleaks: PASS (0 findings)`.
    - `npm run timeline:validate`: exit 0, `Validated 2786 events across 12 months.`
    - `npm run timeline:prepare && npx --no-install tsx scripts/timeline/cli.ts validate-public`: exit 0, `41f1b642389f64c1fca3b9d57fa28c66b11d1993ba564957b23d0905917bd29b`.
    - `git diff --check` and `git diff --exit-code origin/main -- .github/workflows eslint.config.js`: exit 0.

## Validation

Executor obligations:

- Recheck each behavioral expectation (A1–A3) against its cited source separately from checking whether tests pass.
- Confirm B5 in `tests/behavior/snapshot-transactions.test.ts` has no conditional `if ('stderr' in failure)` guard and fails if `stderr` is absent or still mentions `migrate`.
- Record each validation command, its observed exit status, and key output/evidence (including the observed event count and `validate-public` SHA-256 on the merged snapshot) in `Progress`; report any gap or failure before handoff.
- Confirm `eslint.config.js` and `.github/workflows/` match `origin/main` with zero diff and no rule was disabled or weakened.

Final validation — all must succeed (with Node 24 and `gitleaks` on `PATH`):

- `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$HOME/.local/bin:$PATH" && npm run verify` (exit 0: `eslint`, `jscpd` 0 findings, `typecheck`, unit tests, `timeline:validate`, `docs:build`, Playwright e2e)
- `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$HOME/.local/bin:$PATH" && npm run secret:sensor` (exit 0 and prints `SENSOR gitleaks: PASS (0 findings)`, never `UNAVAILABLE`)
- `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$HOME/.local/bin:$PATH" && npm run timeline:validate` (exit 0 and prints `Validated <N> events across 12 months.`)
- `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$HOME/.local/bin:$PATH" && npm run timeline:prepare && npx --no-install tsx scripts/timeline/cli.ts validate-public` (exit 0 and prints the public manifest SHA-256)
- `git diff --check` (exit 0)
- `git diff --exit-code origin/main -- .github/workflows eslint.config.js` (exit 0)
