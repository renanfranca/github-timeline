# Accept GitHub App logins so bot merges do not block history

## Purpose and success

The history fill planned in `.agent/execplans/history-from-2026.md` stopped on its first month. On 2026-10-30, the maintainer's public PR `Rede-ENois/enois-frontend#440` was merged by the GitHub App account `kof-agent-worker[bot]`. GitHub App logins end in `[bot]`, but the shared identity schema rejects them, so the Search result for that merge fails normalization, the day is recorded as retryable `unverified-resource`, never settles, and the backward fill cannot move past October (each run consults only the newest missing historical Search slice).

After this work, an accepted PR merged by a GitHub App is recorded like any other accepted PR: a `pr_merged` event with relationship `accepted_pr`, actor `{ id, login: '<name>[bot]' }` and author renanfranca, and the day settles. Logins that GitHub does not issue (for example `[bot]` alone, `a[bot]x`, or other bracketed text) stay rejected.

## Context and limits

- Base: `main` at `4b6a937`, clean. The aborted fill's data was discarded; `.agent/execplans/history-from-2026.md` stays as an untracked file with the executor's record of the stop and belongs to this work too (commit it unchanged except for one Progress line, see milestone 1).
- Schema: `publicIdentity` in `src/timeline/events.ts` line 19 requires `login` to match `^[a-zA-Z0-9][a-zA-Z0-9-]{0,99}$`. It is used for `actor` and `author` of every event (lines 36 and 37), shared by collection and by the browser, which validates the published monthly files with the same schema.
- Failure path: `identity()` in `scripts/timeline/normalize.ts` line 11 parses `publicIdentity`; `normalizeSearch` calls it for the merger at line 69 (`merged_by` of the Search hit or the PR detail); the throw reaches the `catch` in `acquireSearch`, `scripts/timeline/synchronize.ts` line 157, which notes a retryable `unverified-resource`.
- GitHub user logins are alphanumeric with single hyphens, up to 39 characters; GitHub App bot accounts are `<app-slug>[bot]` and have a numeric ID. The existing pattern is deliberately looser than GitHub's user rule (up to 100 characters, repeated hyphens); keep that looseness and only add an optional literal `[bot]` suffix.
- Subject matching never relies on the login: the subject is numeric ID `6011616` (`subjectId`), and `authored()` rejects any other author ID. Allowing `[bot]` cannot make a bot count as the subject.
- Rendering: no Vue component renders `actor.login`; `src/timeline/filters.ts` uses only `relationship`. Published monthly files already contain `actor` objects, so a bot login becomes visible in public JSON exactly as a human merger's login already is.
- Public data version stays 2: the schema only widens, existing files stay valid, and the browser bundle ships together with the data.
- Limits: do not change event identity, relationships, the request policy, `timeline-data/`, or workflows. Do not run the history fill here; it resumes afterwards with `.agent/execplans/history-from-2026.md`.

## Milestones

### 1. Accept `[bot]` logins and settle the day

Behavior check first (it must fail before the change), in `tests/behavior/public-activity-acquisition.test.ts`, next to `recovers both an authored PR opening and acceptance from separate public search windows` (line 24), reusing its fake client shape:

- B1, accepted PR merged by a GitHub App. Context: Search for 2026-11 returns PR 7 of `example/project`, authored by renanfranca (`{ id: 6011616, login: 'renanfranca' }`), whose detail has `merged_by: { id: 41898282, login: 'example-worker[bot]' }`. Action: `acquireSearch(client, parsePeriod(new URLSearchParams('month=2026-11'), ''))`. Expected: `result.failed` is `false`; the events are exactly `['pr_merged', '2026-11-30T12:28:52Z', 'example-worker[bot]', 'accepted_pr']` and `['pr_opened', '2026-11-30T12:09:08Z', 'renanfranca', 'actor']`; and the month is settled: `result.settled` (field of the `Acquisition` returned by `acquireSearch`, `scripts/timeline/synchronize.ts` line 73) equals what the same scenario with a human merger returns, expected `[{ from: '2026-11-01', to: '2026-11-30' }]`; confirm that value by evaluating `result.settled` in the existing line 24 scenario before writing the assertion, and assert it there too only if that adds no duplication. Before the change this fails because the merge is not normalized and the day stays pending.
- B2, invalid bracketed logins stay rejected. Through the public schema `eventSchema` (or `publicIdentity`) from `src/timeline/events.ts`, assert that a valid event with actor login `example-worker[bot]` parses, and that the same event with login `[bot]`, `a[bot]x`, `a[bot][bot]` or `a[app]` fails. Use one table-driven `it`, each row named by its login.

Edit: in `src/timeline/events.ts`, change the login pattern to `^[a-zA-Z0-9][a-zA-Z0-9-]{0,99}(\[bot\])?$`.

Audit: list every caller of `identity()`, `authored()` and `publicIdentity` (`grep -rn "identity(\|authored(\|publicIdentity" scripts src`) and record in Progress whether any other path receives GitHub App accounts (for example comparison commits by bots during push processing) and whether it now behaves correctly. Fix only if a path is blocked the same way; otherwise record the finding.

Add a Progress line to `.agent/execplans/history-from-2026.md`: "Blocker fixed in `.agent/execplans/accept-github-app-logins.md`; rerun this plan from milestone 1 on a fresh branch from `main` after that fix is merged."

Validation: `npx vitest run tests/behavior/public-activity-acquisition.test.ts` fails on B1 before the edit and passes after; record the failure message. Then `npm run test:unit` and `npm run typecheck`.

Acceptance: B1 and B2 pass; no existing test expectation changed.

### 2. Confirm against the real case, read only

With the maintainer's CLI token in the environment only, fetch the real PR detail and run it through normalization without writing data: `GH_TOKEN="$(gh auth token)" gh api repos/Rede-ENois/enois-frontend/pulls/440 --jq '.merged_by | {id, login}'` must print a login ending in `[bot]`, and parsing `{ id, login }` with `publicIdentity` (a one-off `npx tsx -e` that imports `src/timeline/events.ts`) must succeed. Record the command and output in Progress. Do not run `timeline:sync`.

Acceptance: the real merger identity parses.

## Progress

- [x] Planning on 2026-12-23 at `4b6a937`: root cause confirmed by reading `src/timeline/events.ts:21`, `scripts/timeline/normalize.ts:69` and `scripts/timeline/synchronize.ts:157`; the aborted fill's branch and data were discarded with the maintainer's approval.
- [x] Maintainer approved this plan on 2026-12-23.
- [x] Milestone 1 on 2026-12-23, branch `fix/accept-github-app-logins`:
  - `result.settled` evaluated in the existing human merger scenario before writing B1: `[{"from":"2026-11-01","to":"2026-11-30"}]`. The assertion was added to that scenario (one line, no existing expectation changed) so B1 is compared against the same value. Both scenarios now share a `searchedPullRequestClient(detail, queries)` fake in the test file.
  - B1 (`records an authored PR accepted by a GitHub App and settles its month`) failed before the edit with `AssertionError: expected true to be false` on `expect(result.failed).toBe(false)`, that is, the merge was not normalized and the month stayed unsettled. B2 is an `it.each` table over `eventSchema`, one row per login; before the edit only the `example-worker[bot]` row failed, the four rejections already passed.
  - Edit: `src/timeline/events.ts` login pattern is now `^[a-zA-Z0-9][a-zA-Z0-9-]{0,99}(\[bot\])?$`. After it, `npx vitest run tests/behavior/public-activity-acquisition.test.ts` passed 44 of 44; `npm run test:unit` passed 120 of 120 (exit 0); `npm run typecheck` exit 0.
  - Caller audit (`grep -rn "identity(\|authored(\|publicIdentity" scripts src`): every path parses logins through the same `publicIdentity`, so the one change unblocks all of them and no further fix is needed. Paths that could see GitHub App accounts and were previously affected: `normalize.ts:137` push comparison commits authored by a bot used to throw and add the misleading gap `push-compare-invalid-commit`; they now parse and are skipped by the numeric ID check. `normalize.ts:232` (`authorId` of the resource, for example the subject commenting on a bot's PR or issue) and `normalize.ts:292` (author of a PR the subject merged or closed, for example a bot's PR) used to withhold the event; they now record it with the bot as author, and relationships still depend only on numeric IDs. `normalize.ts:68,86,174,176,320,337` go through `authored()`, which rejects any ID other than `6011616`, so bots never become the subject. `synchronize.ts:140` (Search hit account, queries are `author:renanfranca`) and `synchronize.ts:221` (Events feed actor) compare numeric IDs only. `context.ts:149` is a method named `authored` that compares stored author IDs and does not parse identities.
  - Added the requested Progress line to `.agent/execplans/history-from-2026.md`.
- [x] Milestone 2 on 2026-12-23: `GH_TOKEN="$(gh auth token)" gh api repos/Rede-ENois/enois-frontend/pulls/440 --jq '.merged_by | {id, login}'` printed `{"id":329809631,"login":"kof-agent-worker[bot]"}`; `npx tsx -e "import { publicIdentity } from './src/timeline/events.ts'; console.log(JSON.stringify(publicIdentity.parse(<that object>)))"` printed the same object and exited 0. `timeline:sync` was not run and no data was written.
- [x] Final validation on 2026-12-23 (`origin/main` still `4b6a937`): `npm run verify` exit 0 (unit, typecheck, build and 128 of 128 end to end tests); `git diff --check` exit 0; `git diff --exit-code origin/main -- timeline-data .github/workflows` exit 0. Behavior rechecked against `.agent/specifications/personal-github-timeline.md` line 115: identity and relationships are still decided by numeric IDs, the bot is the performer (`actor`) and the subject stays the accepted author.

## Risks

- **Over-acceptance.** A looser pattern could let malformed logins into public data. Only the literal suffix `[bot]` is added, and B2 covers near misses.
- **Other bot paths.** Bots may appear elsewhere (commit authors in comparisons, comment authors). The audit records them; the subject check by numeric ID keeps them out of the subject's own actions.

## Validation

Executor obligations: recheck the expected behavior against the cited code and the specification's identity rule (`.agent/specifications/personal-github-timeline.md` line 115: numeric IDs decide identity; preserve the distinction between performer and accepted author), separately from whether tests pass; record commands and observed results in Progress; report anything unverified.

Final validation, all must exit 0:

- `npm run verify`
- `git diff --check`
- `git diff --exit-code origin/main -- timeline-data .github/workflows`
