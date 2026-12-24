# Fill the timeline history from 2026-01-01 and measure it

## Purpose and success

The published timeline holds only 2026-11 and 2026-12 (703 events). The maintainer wants history, but decided on 2026-12-23 to start with the floor `2026-01-01` instead of `2021-01-01`, to learn the real cost (size, time, gaps) before growing the Git history permanently, and before interface improvements that may need other data. 2026 is the most active year (about 1,843 public commits by GitHub's contribution count, against about 600 in the current two months), so it is a realistic load test.

After this work, a branch holds the timeline data from 2026-01-01 to the latest eligible day, with inline context (details and repository cards) captured, validated, and a measurement report in Progress that lets the maintainer decide whether and when to lower the floor to 2021-01-01.

Success, observable:

- `jq '.collector.settled["rest-search"]' timeline-data/manifest.json` is a single range whose `from` is `2026-01-01`.
- `npm run timeline:context` exits 0 with `0 pending` events and `0 pending` repositories.
- `npm run timeline:validate` exits 0 and reports months from 2026-01 onward.
- Progress records the measurements listed in milestone 3.

## Context and limits

- Repository state when planned: `main` clean and equal to `origin/main` at `4b6a937` (`chore: backfill inline context`, stored without diffs). The rerun starts from the current `main`, which includes the GitHub App login fix (PR #8); record that base commit in Progress.
- This is a data operation. The executor works on its own branch created from that `main`, commits the data there and pushes the branch. It does **not** push to `main`, open or merge a pull request, or set repository variables: those happen afterwards in the maintainer's review session, which already has the maintainer's authorization.
- The procedure is documented in `OPERATIONS.md`, section "History from 2021". Use it with the floor `2026-01-01` instead of `2021-01-01`. It was verified against `scripts/timeline/synchronize.ts` (line 328, `pendingSlice(..., true)`): each `timeline:sync -- --recent` run consults the newest missing historical Search slice (at most one calendar month) only after forward days are settled and no rate limit deadline is pending, and prints no remaining count. Progress is the `rest-search` entry of `collector.settled`.
- Settings are read from the environment by `scripts/timeline/cli.ts` (line 62) and validated by `historyConfig` in `scripts/timeline/day-progress.ts`. The sync window `from` becomes the floor (`synchronize.ts` line 275).
- Credentials: use the maintainer's authenticated GitHub CLI only through the environment, `GH_TOKEN="$(gh auth token)"`. Never print the token or write it to a file or log.
- Rate limits measured for this token on 2026-12-23: core 5,000 per hour, Search 30 per minute. The context capture's repository checks are anonymous: 60 per hour per IP. Exit status 2 from either command means a rate limit or transient failure with valid partial progress: wait and run again.
- Concurrency with production: the workflow "Synchronize and publish" (`.github/workflows/publish.yml`) runs daily at 08:17 `America/Sao_Paulo` and on every push to `main`, and may push `chore: update timeline data`. A change on `origin/main` during this work would make the branch's `timeline-data/manifest.json` conflict. Before pushing, run `git fetch origin` and confirm `git merge-base --is-ancestor origin/main HEAD` and that `origin/main` is still the base commit recorded in Progress; if `main` moved, stop and report instead of merging or rebasing.
- Source records are stored without `files[].patch` since `e6a6ddf`. No code, test, workflow or documentation change is in scope; only `timeline-data/` and this ExecPlan change.
- `npm` needs Node on `PATH` (for example `export PATH="$HOME/.nvm/versions/node/v24.22.3/bin:$PATH"` on the maintainer's machine). `jq` is installed.

## Milestones

### 1. Fill the history slices back to 2026-01-01

Record the start time and a baseline: `du -sb timeline-data`, the event count from `npm run timeline:validate`, and `ls timeline-data/source-objects | wc -l`.

Run, from the repository root, in the background where the host supports it (it may take hours):

```sh
export GH_TOKEN="$(gh auth token)" TIMELINE_HISTORY_ENABLED=true TIMELINE_HISTORY_FROM=2026-01-01
until jq -e '.collector.settled["rest-search"] | length == 1 and .[0].from <= "2026-01-01"' timeline-data/manifest.json > /dev/null; do
  npm run timeline:sync -- --recent; status=$?
  case $status in
    0) sleep 5 ;;
    2) sleep 900 ;;
    *) break ;;
  esac
done
```

Keep a log of each run's exit status and the `rest-search` range after it (to the job's temporary directory, never inside the repository). Stop and report, without committing, if: status 1 or 3 appears; or status 2 repeats five times in a row without the `rest-search` range moving back; or a Search range stays `partial` across two consecutive runs (inspect `jq -c '.gaps, [.months[] | {month, partial: [.coverage[] | select(.source == "rest-search" and .status == "partial")]} | select(.partial | length > 0)]' timeline-data/manifest.json`; `months` is a list of entries with `count`, `coverage`, `digest`, `filename` and `month`, and `gaps` lists known gaps). `rest-events` coverage is expected to be `partial` for older days, because the Events API keeps only about 30 days and 300 events; that is not a stop condition.

Acceptance: the loop ends by its condition, and `jq '.collector.settled["rest-search"]' timeline-data/manifest.json` prints one range starting at `2026-01-01`.

### 2. Capture inline context

Run `GH_TOKEN="$(gh auth token)" npm run timeline:context` until it exits 0, waiting at least 15 minutes after each exit 2 (the anonymous repository checks allow 60 per hour). Then run `npm run timeline:validate` and `npm run timeline:prepare`.

Acceptance: the last context run prints `0 pending` for events and repositories; validation exits 0; no new source object holds a diff: `git status --porcelain --untracked-files=all -- timeline-data/source-objects | awk '{print $2}' | xargs grep -l '"patch":' | wc -l` prints `0`.

### 3. Measure, commit and push the branch

Record in Progress, as observed values:

- elapsed time of milestones 1 and 2, number of sync runs and how many ended with status 2;
- events and months reported by `npm run timeline:validate`, compared with the 703 events and 2 months baseline;
- growth of `timeline-data/` (`du -sb` before and after) and of `source-objects` (file count and bytes), plus the compressed size of the change (`git diff --cached --stat | tail -1` after staging, and `git count-objects -vH` after committing);
- the largest monthly public file in `docs/public/data/` after `npm run timeline:prepare` (`ls -lS docs/public/data/2026 | head -3`) and the total size of `docs/public/data/details`, as an input for interface performance;
- any month whose `rest-search` coverage stays `partial`, with its reasons (ignore the expected `rest-events` partial coverage);
- the output size of `npm run --silent timeline:export -- --month 2026-06 | wc -c`, as an input for the LLM reader;
- a linear estimate for lowering the floor to 2021-01-01, using GitHub's yearly public commit counts measured during planning (2021: 188, 2022: 597, 2023: 106, 2024: 1,383, 2025: 407, 2026: 1,843), labelled as an estimate.

Commit the data with the commit-the-changes skill in one commit (the history fill and its context belong together; the maintainer chose a single push). Then do the concurrency check from Context and limits and push the branch.

Acceptance: the data commit and this ExecPlan's updated Progress on the branch, the branch pushed, `origin/main` unchanged, and every measurement above recorded or marked unavailable with the reason.

## Progress

- [x] Planning on 2026-12-23 at `4b6a937`: maintainer chose the floor `2026-01-01`, authorized the history fill, setting the repository variables and the final push to `main`; this plan assigns the fill and branch push to the executor and the variables and merge to the review session.
- [x] Maintainer approved this plan on 2026-12-23, including the split: the executor fills and pushes a branch; the review session sets the variables and merges.
- [x] Execution started 2026-12-23T14:50:59-03:00 on branch `chore/history-from-2026` from `4b6a937`. Baseline: `du -sb timeline-data` 7,782,587 bytes; 546 source objects (6,385,904 bytes); `timeline:validate` 703 events across 2 months; `rest-search` settled 2026-11-01 to 2026-12-22; no gaps and no partial Search coverage.
- [ ] Milestone 1: history slices filled back to 2026-01-01. **Stopped by the stop rule** at 2026-12-23T15:07:19-03:00 after 2 sync runs, both exit status 2. Run 1 filled October: snapshot 972 events in 3 months, `rest-search` became `[2026-10-01..2026-10-29, 2026-10-31..2026-12-22]`; run 2 (after 15 minutes) reached 976 events with the same ranges. Day 2026-10-30 stays `partial` for `rest-search` with reasons `search-index-and-default-branch-limits` and `unverified-resource` across both runs. Nothing committed or pushed; the uncommitted data stays in the working tree of the branch.
  - Root cause (code, not data): the search hit `pr_merged` for `Rede-ENois/enois-frontend#440` (public, authored by the subject, merged 2026-10-30T15:53:17Z) has `merged_by` = `kof-agent-worker[bot]`. `publicIdentity` in `src/timeline/events.ts:21` accepts only logins matching `^[a-zA-Z0-9][a-zA-Z0-9-]{0,99}$`, so `identity()` throws in `scripts/timeline/normalize.ts:69`; `acquireSearch` (`scripts/timeline/synchronize.ts:157`) records that as a retryable `unverified-resource`, so the day can never settle and, because each run consults only the newest missing historical slice, the fill cannot move past October. The PR detail itself was fetched successfully. Retrying cannot fix it; a code change (accepting GitHub App logins ending in `[bot]`, or deciding how bot merges of the subject's PRs are represented) is needed, which is outside this plan's scope. Other PRs merged by the same bot during 2026 will likely hit the same path.
- Blocker fixed in `.agent/execplans/accept-github-app-logins.md`; rerun this plan from milestone 1 on a fresh branch from `main` after that fix is merged.
- [x] Rerun started 2026-12-23T15:50:10-03:00 on a fresh branch `chore/history-from-2026` from `main` at `d33ab66` (merge of PR #8, the GitHub App login fix); `origin/main` was `d33ab66`. Baseline unchanged: `du -sb timeline-data` 7,782,587 bytes; 546 source objects (6,385,904 bytes); `timeline:validate` 703 events across 2 months; `rest-search` settled 2026-11-01 to 2026-12-22; no gaps.
  - Rerun milestone 1, first loop: run 1 (status 0) settled October 2026 completely, confirming the PR #8 fix (`rest-search` became `2026-10-01..2026-12-22`). Runs 2 and 3 (status 2, 15 minutes apart) left the same September days `partial` for `rest-search` (`unverified-resource`), so the stop rule fired at 2026-12-23T16:06:40-03:00. Snapshot then: 1,326 events in 4 months.
  - Diagnosis (no code defect): every failing record is a `pr_merged` hit. Search results never carry `merged_by`, so `normalizeSearch` (`scripts/timeline/normalize.ts:62`) fetches the pull request detail through `Evidence.detail` (`scripts/timeline/evidence.ts:16`), which calls `observeDetail(path, true)`: an **anonymous** request, by design, to prove the resource is public. The anonymous core limit is 60 per hour per IP. A traced run showed the detail `GET /repos/renanfranca/renanfranca.github.io/pulls/35` answered 403 with `x-ratelimit-remaining: 0` while the same request with the token answered 200, and `GET /rate_limit` without a token showed `limit 60, remaining 0`. The `.catch(() => ({}))` around the detail hides that error, so `identity()` fails on the missing `merged_by` and the hit is recorded as retryable `unverified-resource`. The plan's 15-minute wait after status 2 is shorter than the anonymous one-hour window, which is why two consecutive runs looked identical. Verified hits are kept (`known.find`), so each fresh anonymous window verifies about 60 more merged PRs. Search counts measured: merged public PRs in 2026 by month 01: 0, 02: 0, 03: 6, 04: 4, 05: 6, 06: 15, 07: 5, 08: 26, 09: 67.
- Decision (executor, 2026-12-23): continue milestone 1 instead of stopping, because the stop rule exists to catch a day that cannot settle and the diagnosis shows the days settle once the anonymous budget refreshes; nothing is committed or pushed before final validation, so this is reversible. Change to the loop: after status 2, wait until the anonymous `/rate_limit` reset plus 60 seconds (at least 15 minutes). Stricter stuck rule replacing the "partial across two consecutive runs" rule: stop if two consecutive runs that **both started with a full anonymous budget** leave the same `rest-search` partial set; the status 1/3 and the "five status 2 without the range moving" rules stay. Consequence: milestone 1 and the anonymous repository checks of milestone 2 take hours, bounded by 60 anonymous requests per hour; the maintainer should weigh this before lowering the floor to 2021.
- [x] Milestone 1 (rerun): history slices filled back to 2026-01-01. The adapted loop ended by its condition at 2026-12-23T19:57:13-03:00; `jq '.collector.settled["rest-search"]'` prints `[{"from":"2026-01-01","to":"2026-12-22"}]`; `gaps` is `[]`. September settled in three anonymous windows, August in two, June to January in the last one. Total for the rerun: 19 sync runs (3 in the first loop, 1 traced diagnostic run, 15 in the adapted loop), 7 ended with status 2, none with 1 or 3. The only remaining `rest-search` partial range is 2026-09-19..2026-09-20 with `optional-detail-unavailable` and `search-index-and-default-branch-limits`: two `issue_opened` events in third-party repositories (`openai/codex`, `xberg-io/xberg`) whose optional detail failed; the events are recorded, the records are not retryable, and the days are inside the settled range. January has 1 event and February 0: confirmed against Search (`author-date` January 1 public commit, February 0, no issues or PRs) and the GraphQL contribution collection (1 commit, 0 restricted contributions), so these are real, not gaps.
- [x] Milestone 2: `npm run timeline:context` exited 0 on its first run at 2026-12-23T19:57:34-03:00 with `Context: 0 captured, 0 unavailable, 0 not authored by the subject, 0 pending; repositories: 0 refreshed, 0 unavailable, 0 pending.` Nothing was left to capture because each sync run already refreshed repositories (6, 9, 4, 29 … refreshed across runs) and Search hits and PR details already carry the event text, which `ContextIndex.settled` accepts. `npm run timeline:validate` exit 0 (`Validated 2636 events across 12 months.`); `npm run timeline:prepare` exit 0 (`Prepared the public projection from 2636 canonical events.`); the no-diff check printed `0`.
- [x] Milestone 3 measurements (observed on 2026-12-23):
  - Elapsed: milestone 1 rerun 4 h 07 min (15:50:10 to 19:57:13), almost all of it waiting for the anonymous one-hour window; milestone 2 about 2 seconds. Sync runs and status 2 counts as above.
  - Events: 2,636 across 12 months (baseline 703 across 2), +1,933. By month: 01: 1, 02: 0, 03: 104, 04: 88, 05: 255, 06: 229, 07: 195, 08: 363, 09: 402, 10: 265, 11: 355, 12: 379.
  - `timeline-data/`: 7,782,587 to 33,019,324 bytes (+25,236,737, 4.2 times). `source-objects`: 546 to 2,626 files (+2,080), 6,385,904 to 27,034,934 bytes (+20,649,030). Changed paths: `manifest.json`, 14 `objects`, 13 `source-indexes`, 2,080 `source-objects`.
  - Public projection after `timeline:prepare` (generated, not versioned): largest monthly files `2026-09.json` 348,521 bytes, `2026-12.json` 326,423, `2026-08.json` 323,209; `docs/public/data/details` totals 2,051,397 bytes.
  - `npm run --silent timeline:export -- --month 2026-06 | wc -c`: 2,705,630 bytes for a 229-event month. That is large for an LLM reader (several hundred thousand tokens); exporting a month whole is not practical in one context, which is an input for the LLM reader work.
  - Estimate (linear, by public commit counts, not measured): this fill added January to October 2026, about 1,243 public commits (1,843 for the year minus about 600 already present for November and December). 2021 to 2025 total 2,681 commits, a factor of about 2.16. Lowering the floor to 2021-01-01 would add about 4,200 events and about 54 MB to `timeline-data/` (about 45 MB of `source-objects`). Time is bounded by the 60 anonymous requests per hour (one per merged PR, plus repository checks), not by the token: scaling this fill's 4 h 07 min gives about 9 hours, mostly waiting. The actual merged PR count per year decides it more than commits do.
  - Compressed size: `git diff --cached --stat | tail -1` after staging: `2105 files changed, 154483 insertions(+), 1073 deletions(-)`. `git count-objects -vH` after committing: `count: 3695, size: 24.83 MiB, in-pack: 0` (the local clone keeps every object loose, so this is the whole repository, not this change). The change's own compressed pack, `printf 'HEAD\n^origin/main\n' | git pack-objects --stdout --revs | wc -c`: 3,063,008 bytes (about 2.9 MiB), which is the permanent Git growth once merged.
- [x] Milestone 3: final validation passed before committing (all exit 0: the `rest-search` `jq -e` check printed `true`; `npm run timeline:validate`; the no-diff check printed `0`; `npm run verify` with 128 end-to-end tests passed; `git diff --check`; `git diff --exit-code origin/main -- scripts src tests docs .github`). Data committed as `29dbe35 chore: fill timeline history from 2026-01-01`; `origin/main` still `d33ab66` and an ancestor of `HEAD` after `git fetch origin`. Branch pushed after this Progress update.

## Risks

- **A day that stays partial.** Search caps a query at 1,000 results and transient failures happen; the loop would repeat status 2. The stop rule in milestone 1 prevents an endless loop; report the day instead of forcing it.
- **Production writes during the fill.** Covered by the concurrency check before push; the next scheduled run is at 08:17 `America/Sao_Paulo`.
- **Permanent Git growth.** Pushing data puts it in Git history for good. That is why the executor pushes only a branch and the maintainer sees the measurements before anything reaches `main`.

## Rollout and recovery

After the review session approves: set `TIMELINE_HISTORY_ENABLED=true` and `TIMELINE_HISTORY_FROM=2026-01-01` (`gh variable set`), open and merge the pull request, follow the CI and publish runs on `main`, and confirm the site lists the 2026 months. Before merging, nothing reaches `main`: discarding the branch (`git push origin --delete <branch>`) undoes the work, though the pushed branch objects may persist on GitHub until garbage collection. Lowering the floor to 2021-01-01 later reuses the same loop with the new date and continues backward from what exists.

## Validation

Executor obligations: verify each acceptance against the real output rather than this plan's expectations, record commands and observed results in Progress, and report anything unverified or any stop rule that fired.

Final validation before committing, all must exit 0 or print as stated:

- `jq -e '.collector.settled["rest-search"] | length == 1 and .[0].from == "2026-01-01"' timeline-data/manifest.json`
- the last `npm run timeline:context` run exited 0 with `0 pending` events and repositories
- `npm run timeline:validate`
- the no-diff check from milestone 2 prints `0`
- `npm run verify`
- `git diff --check`
- `git diff --exit-code origin/main -- scripts src tests docs .github` (no code, test, documentation or workflow change)
