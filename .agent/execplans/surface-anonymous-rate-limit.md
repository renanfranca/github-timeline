# Persist the anonymous rate limit deadline and wait for it in the fill loop

## Purpose and success

Filling history is bounded by GitHub's anonymous limit of 60 requests per hour per IP address: every merged PR found by Search needs its detail fetched anonymously (to prove the resource is public), and the inline context capture checks repositories anonymously. During the 2026 fill (`.agent/execplans/history-from-2026.md`, Progress) this limit was the real bottleneck, but nothing told the operator when it would reset:

- `GitHubRest` already tracks the anonymous deadline in memory (`publicRetryAt`, `scripts/timeline/adapters/github-rest.ts` lines 64, 77, 87), but the collector state in `.timeline-state/state.json` saves only the authenticated `retryAt` (`scripts/timeline/collector-state.ts` line 5, `scripts/timeline/synchronize.ts` line 367, `scripts/timeline/cli.ts` line 82). The deadline is lost when the run ends.
- The fill loop documented in `OPERATIONS.md` (section "History from 2021", line 57) sleeps a fixed 900 seconds after exit status 2, shorter than the one-hour anonymous window, so consecutive runs repeat the same failures and the loop's stuck rule fires falsely.

After this work, a run that hits the anonymous limit saves its reset time as `publicRetryAt` in `.timeline-state/state.json`. The next run in the same checkout respects it without a network request, and the documented loop sleeps until the later of the two saved deadlines (at least the current 900 seconds). The 2021 fill can then follow `OPERATIONS.md` as written.

Observable success:

- after a sync whose anonymous PR detail request answers 403 with `x-ratelimit-remaining: 0` and `x-ratelimit-reset: R`, the returned collector state contains `publicRetryAt: R * 1000`, and the affected day stays pending (status 2), as it does today;
- a client constructed with a future `publicRetryAt` makes no anonymous request before that time, but still makes authenticated requests;
- `.timeline-state/state.json` accepts, saves and migrates `publicRetryAt`;
- the `OPERATIONS.md` loop computes its sleep from that file.

## Context and limits

- Base: `main` at `c97ad0e` (after PR #9, history from 2026-01-01). Worktree clean except this plan.
- Correction to the review that led to this plan: the anonymous 403 is not hidden from the exit status. `normalizeSearch` (`scripts/timeline/normalize.ts` line 66) catches the detail failure and returns `{}`, `identity()` then fails on the missing `merged_by`, and `acquireSearch` (`scripts/timeline/synchronize.ts` lines 157 to 160) records a retryable `unverified-resource`, so the run already ends with status 2. What is lost is only the deadline. Do not change `normalize.ts` line 66: the coverage reason `unverified-resource` stays truthful (the resource was not verified) and is already mapped in the interface (`docs/components/timeline/messages.ts` line 130).
- `context.ts` line 253 already treats `client.publicRetryAt > now` as limited, and `recover-legacy.ts` line 90 already stops on it. Seeding the client with a saved `publicRetryAt` therefore extends existing behavior instead of adding a new rule.
- In GitHub Actions the state directory is ephemeral, so production behavior does not change. A daily run that hits the anonymous limit still ends with status 2 and the `acquisition-status` job still reports it; the next run retries. That is out of scope here.
- Unchanged: exit codes, coverage reasons, public data and its schema, the request policy (which requests are anonymous), the history slice gating at `synchronize.ts` line 327, `timeline-data/`, workflows.
- Node on `PATH`: `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$PATH"` on the maintainer's machine.

## Milestones

### 1. Save and honor the anonymous deadline

Behavior checks first; each must fail before the change. Put them in the existing behavior files that already exercise these paths (synchronization and client rate limits in `tests/behavior/public-activity-acquisition.test.ts`, state recovery in `tests/behavior/dataset-recovery.test.ts`), reusing their fakes.

- B1, the sync result carries the anonymous deadline. Context: a fake transport where Search returns one merged PR authored by the subject without `merged_by`, and the **anonymous** request (no `Authorization` header) for that PR's detail answers 403 with `x-ratelimit-remaining: 0` and `x-ratelimit-reset` set to a time R seconds in the future; authenticated requests succeed. Action: `synchronize(store, client, period, {}, now)` for the day of the merge (an explicit period is enough; `'recent'` is not required). Expected: `result.failed` is `true`; `result.state.publicRetryAt` equals `R * 1000`; the day is not in `collector.settled['rest-search']` of the returned snapshot manifest. Before the change `result.state` has no `publicRetryAt`.
- B2, a saved deadline is honored without a network request. Context: `new GitHubRest({ transport, token, publicRetryAt: now + 60000, now: () => now })`. Action: request one path anonymously and another with the token. Expected: the anonymous request rejects with `GitHubError` whose `retryAt` is `now + 60000`, and the transport saw only the authenticated request. Then, with the clock moved past the deadline, the anonymous request reaches the transport. Before the change the constructor ignores the option and the anonymous request reaches the transport.
- B3, the state file keeps the deadline. Extend the existing recovery scenario around `tests/behavior/dataset-recovery.test.ts` line 99: a legacy state file with `retryAt: 12345` and `publicRetryAt: 67890` (plus the obsolete keys already there) migrates to exactly `{ retryAt: 12345, publicRetryAt: 67890 }`; an invalid `publicRetryAt` (for example a negative number) is dropped like an invalid `retryAt`. The existing expectation `{ retryAt: 12345 }` for a file without `publicRetryAt` must stay unchanged.

Edits:

- `scripts/timeline/adapters/github-rest.ts`: optional constructor option `publicRetryAt`, initializing `anonymousLimitedUntil` like `retryAt` initializes `limitedUntil`.
- `scripts/timeline/synchronize.ts`: `CollectorState` gains optional `publicRetryAt`; the returned state includes `publicRetryAt: client.publicRetryAt || undefined`.
- `scripts/timeline/collector-state.ts`: schema field `publicRetryAt` (same rule as `retryAt`), kept by `migrateCollectorState`.
- `scripts/timeline/cli.ts`: both `sync` and `context` construct the client with the saved `publicRetryAt`; `context` saves `publicRetryAt: client.publicRetryAt || undefined` next to `retryAt` (`sync` already saves `result.state`).

Validation: `npx vitest run tests/behavior/public-activity-acquisition.test.ts tests/behavior/dataset-recovery.test.ts` fails on B1, B2 and B3 before the edits (record each failure message) and passes after; then `npm run test:unit` and `npm run typecheck`.

Acceptance: B1 to B3 pass and no existing expectation changed.

Coverage gap to record, not to close: the two `cli.ts` lines are glue with no CLI-level test in this repository (no test spawns `timeline:sync` or `timeline:context`); they are covered by typecheck and by milestone 2's manual check of the state file shape.

### 2. Make the documented loop wait for the saved deadline

Edit `OPERATIONS.md`, section "History from 2021":

- In the loop, replace `2) sleep 900 ;;` with a wait until the later saved deadline plus 60 seconds, never less than 900 seconds, for example:

  ```sh
      2) reset=$(jq -r '[.retryAt // 0, .publicRetryAt // 0] | max / 1000 | floor' .timeline-state/state.json 2>/dev/null || echo 0)
         wait=$(( reset + 60 - $(date +%s) )); sleep $(( wait > 900 ? wait : 900 )) ;;
  ```

- In the paragraph after the loop (line 64), state that a merged PR's detail and the context capture's repository checks use the anonymous limit of 60 requests per hour per IP, that its deadline is saved as `publicRetryAt` next to `retryAt`, and that the loop sleeps until the later one. Keep the existing statement about skipping history accurate: today history is skipped only while the authenticated `retryAt` is pending (`synchronize.ts` line 327); do not claim it also waits for `publicRetryAt`.
- In the `timeline:context` paragraph (line 66), mention that its anonymous deadline is saved the same way.

Manual check, recorded in Progress with output: with `jq` and `bash`, evaluate the new sleep computation against three temporary state files under the job's temporary directory (never inside the repository): no file, a file with only `retryAt` 30 minutes ahead, and a file with `publicRetryAt` 50 minutes ahead and `retryAt` 10 minutes ahead. Expected waits, within a few seconds: 900, about 1,860 (30 minutes plus 60 seconds), and about 3,060 (the later deadline, 50 minutes, plus 60 seconds). Record the three computed values; any deviation from "max(latest deadline + 60 − now, 900)" is a defect.

Acceptance: the loop snippet in `OPERATIONS.md` matches what was checked, and no statement in the section contradicts the code.

## Progress

- [x] Planning on 2026-12-24 at `c97ad0e`: read `github-rest.ts` (lines 60 to 140), `normalize.ts` line 66, `synchronize.ts` lines 123 to 176 and 256 to 367, `collector-state.ts`, `cli.ts` lines 55 to 85, `context.ts` line 253, `recover-legacy.ts` line 90, `OPERATIONS.md` lines 49 to 66, and the interface reason map.
- [x] Maintainer approved this plan on 2026-12-24.
- [x] Milestone 1 on 2026-12-24, branch `feat/persist-anonymous-retry-deadline`.
  - B1 added to `tests/behavior/public-activity-acquisition.test.ts`. Red before the change: `expected undefined to be 1797771600000`. The fake answers 403 only to the PR detail request without `Authorization`, so the deadline can only come from the anonymous limit. The client needs the injected clock (`now: () => now`): with the real clock the fixture's reset was already past and the client fell back to `now + 60000`. The day's absence from `settled['rest-search']` is asserted with `toBeUndefined()` after checking that the returned manifest settled only `rest-events` for that day.
  - B2 added to the same file. Red before the change: `expected { status: 200, …(3) } to be an instance of GitHubError`.
  - B3 added to `tests/behavior/dataset-recovery.test.ts` as a separate two-case scenario through the real `timeline:migrate` CLI, leaving the existing `{ retryAt: 12345 }` expectation untouched. Red before the change for the valid case: `expected { retryAt: 12345 } to deeply equal { Object (retryAt, publicRetryAt) }`; the invalid case (`-1`) already passed and is kept as a regression check.
  - Collateral red between the B1 and B3 edits, confirming the CLI wiring matters: `reports invalid history settings through the real CLI` failed with zod `Unrecognized key: "publicRetryAt"` because `sync` returned the new field before the strict schema accepted it. Resolved by the schema edit.
  - Edits: `github-rest.ts` (option `publicRetryAt`), `synchronize.ts` (`CollectorState.publicRetryAt`, returned state), `collector-state.ts` (schema and migration), `cli.ts` (`sync` and `context` seed the client; `context` saves the deadline).
  - `npx vitest run tests/behavior/public-activity-acquisition.test.ts tests/behavior/dataset-recovery.test.ts`: 66 passed. `npm run typecheck`: exit 0. `npm run test:unit`: 12 files, 124 tests passed.
  - Coverage gap recorded: the `cli.ts` client construction and the `context` save have no dedicated CLI test (no test spawns `timeline:sync` against a fake or `timeline:context`); they rely on typecheck and the collateral failure above.
- [x] Milestone 2 on 2026-12-24. `OPERATIONS.md` loop and the two following paragraphs updated; the text says history is skipped only while `retryAt` is pending and that `timeline:context` makes no anonymous request before `publicRetryAt` (it does not sleep). Manual check in bash with jq, using the exact two lines from `OPERATIONS.md` in a temporary directory outside the repository: no file → 900; only `retryAt` 30 minutes ahead → 1860; `publicRetryAt` 50 minutes ahead and `retryAt` 10 minutes ahead → 3060. All match max(latest deadline + 60 − now, 900).
- [x] Final validation on 2026-12-24: `npm run verify` exit 0 (unit: 124 passed; e2e: 128 passed); `git diff --check` exit 0; `git diff --exit-code origin/main -- timeline-data .github/workflows` exit 0.

## Decisions

- **Keep `unverified-resource` instead of a new `rate-limited` coverage reason.** A new reason would add public data vocabulary and an interface message for a condition that is transient and already reflected in exit status 2. The saved deadline gives the operator what was missing. Consequence: the manifest still cannot tell a rate-limited day from another unverified one; the deadline file and the exit status can.
- **Do not skip the history slice while `publicRetryAt` is pending.** Months without merged PRs still settle during the anonymous window; skipping would slow the fill. Consequence: a run started inside the window may record a few retryable failures, which the next run after the deadline resolves.

## Validation

Executor obligations: recheck each expectation against the cited code separately from whether tests pass (in particular that B1 uses an anonymous request, without `Authorization`, so it would fail if the deadline came from an authenticated limit); record each command and its observed result in Progress; record the coverage gap of milestone 1 and anything unverified.

Final validation, all must exit 0:

- `npm run verify`
- `git diff --check`
- `git diff --exit-code origin/main -- timeline-data .github/workflows`
