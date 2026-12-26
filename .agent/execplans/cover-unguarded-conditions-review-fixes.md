# Apply the review fixes to the unguarded conditions work

## Purpose and success

The review of `test/cover-unguarded-conditions` found one test that checks less than its name says, and two notes that would mislead the next plan. After this work:

- A legacy recovery that searches more than the day it works on fails a unit test. Today it passes.
- `.agent/execplans/cover-unguarded-conditions.md` describes `recover-legacy.ts:129` and `:150` as they really behave.

## Context and limits

The collector recovers old actions one civil day per run (America/Sao_Paulo, UTC−3). For that day it queries GitHub Search four times, each query ending in a UTC range such as `created:2026-11-30T03:00:00Z..2026-12-01T02:59:59Z`.

- **Work on the existing branch `test/cover-unguarded-conditions`.** It is not merged yet, and these fixes belong to the same pull request. Do not create another branch.
- Change only `tests/behavior/legacy-recovery-scope.test.ts`, `tests/fixtures/legacy-store.ts`, `.agent/execplans/cover-unguarded-conditions.md` and this plan. No production file changes.
- Keep every test name and existing assertion. Add no test, `vi.mock`, `vi.fn` or `vi.spyOn`.
- Do not cover `recover-legacy.ts:50` to `:52` here. That gap stays open and needs its own plan.

## Milestones

### 1. The test checks the period sent to Search

In `tests/fixtures/legacy-store.ts`, `legacyClient` gives its route only the path. Pass the Search query as a second argument: the `q` parameter, or an empty string when there is none. Existing routes ignore it and stay unchanged.

In `tests/behavior/legacy-recovery-scope.test.ts`, extend `works on one legacy day per run and consults Search only for that day`. Collect the period of every request under `/search/` and expect exactly one distinct period.

| Context | Action | Expected |
| --- | --- | --- |
| PR 8 missing on 2026-11-30, PR 9 missing on 2026-11-29 | One recovery run | The existing assertion holds, and the only period searched is `2026-11-30T03:00:00Z..2026-12-01T02:59:59Z` |

Sources: `consult` in `scripts/timeline/recover-legacy.ts` searches `this.period`, the selected day; `utcBounds` in `src/timeline/calendar.ts` turns it into UTC; `searchWindow` in `scripts/timeline/synchronize.ts` writes the range with an inclusive last second. Write the expected value as a literal, not computed with `utcBounds`.

The behavior already exists, so the test passes on arrival. Prove it with two mutations of the period passed to `this.request.search` in `consult`, in a temporary copy outside the repository. Each must fail this test:

- start one day earlier: `{ kind: 'interval', from: '2026-11-29', to: this.request.day }`
- end one day later: `{ kind: 'interval', from: this.request.day, to: '2026-12-01' }`

### 2. The two notes are accurate

In the Progress of `.agent/execplans/cover-unguarded-conditions.md`:

- **`recover-legacy.ts:129`**: move it from "Lines left open" to "Remaining lines with a surviving condition mutant, and why no test was added". Reason: recovery consults one complete day and passes no narrower bounds, so `Outcomes.finish` leaves the day unsettled exactly when it reports a failure. Both halves of `complete` always agree.
- **`recover-legacy.ts:150`**: keep it open, but replace the "looks like a defect" conclusion. When one resource is stored under two names of the same repository id, the groups share a key and one waits for the next run. The review simulated four consecutive runs with the resource available and with it gone: the first run settled one action, the second settled the other, and nothing was lost. It is a delay of one run.

## Progress

- [x] Planning on 2026-12-25 at `c2dbc00`: prototyped milestone 1 in a temporary copy. The 38 legacy tests passed, both mutations failed the test, and typecheck and ESLint passed. With `!result.failed` removed from line 129, all 222 unit tests still passed, consistent with the reasoning above.
- [x] Maintainer approved this plan on 2026-12-25, including execution on the existing branch.
- [x] Milestone 1 on 2026-12-25. `legacyClient` passes each route the Search `q` (or an empty string), and the test collects the range after the last qualifier of every `/search/` query. It passed on arrival with all 222 unit tests, typecheck and ESLint. In a temporary copy outside the repository, both mutations failed only this test: starting a day earlier received `2026-11-29T03:00:00Z..2026-12-01T02:59:59Z`, ending a day later received `2026-11-30T03:00:00Z..2026-12-02T02:59:59Z`. The copy was deleted.
- [x] Milestone 2 on 2026-12-25. `recover-legacy.ts:129` moved to the surviving mutant list with the reason above; the `:150` note now records a delay of one run instead of a defect.
- [x] Final validation on 2026-12-25. `npm run verify` exited 0 on the first run: 222 unit tests and 128 e2e runs passed. `npm run secret:sensor` printed `SENSOR gitleaks: PASS (0 findings)`. The protected path diff against `c2dbc00` exited 0, `git status` showed only the four files named in the limits, and `git diff --check` passed.

## Validation

Record the observed failure of each mutation in Progress, and delete the temporary copy.

Final validation, where each item must exit 0 or print as stated:

- `npm run verify`, with 222 unit tests and 128 e2e runs
- `npm run secret:sensor` prints `SENSOR gitleaks: PASS (0 findings)`
- `git diff --exit-code c2dbc00 -- src scripts docs timeline-data .github playwright.config.ts eslint.config.js .jscpd.json package.json`
- `git status --porcelain --untracked-files=all` shows only the four files named in the limits
- `git diff --check`

If `npm run verify` fails only in the e2e test `real projection`, which is sensitive to machine load, run that spec alone, record both results and run `npm run verify` again. The work is complete only with a full run that exits 0.
