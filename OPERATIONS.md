# Timeline operations

## Data and limits

The collector verifies the fixed public identity renanfranca (ID 6011616), and uses public scope at the time of the recorded activity as evidence of eligibility. Known logical actions reuse their stored facts and may gain source provenance. Complete relevant records returned by public Events, public-filtered Search, GH Archive, and anonymous complementary endpoints are retained. Inline context capture is the one exception to anonymous complements: it requests event detail with the configured token, but only inside a repository that an anonymous request confirmed public in the same run (see Inline context below). A recorded public event remains eligible if its repository or resource later becomes private or disappears. Optional detail failure uses a factual label when identity and action are established, records a coverage limitation, and allows the consulted day to settle. The same UTC instants, civil dates in America/Sao_Paulo, IDs and versioned schemas are used by collection and rendering. The REST Events source is delayed and limited to 30 days and 300 records. Search relies on public indexed objects, a 1,000-result cap per query and default-branch commit search. It cannot establish exhaustive activity or every historic transition. Merged PRs authored by Renan are searched separately from actor-driven archive collection.

Coverage is recorded for each source, including consulted, partial and deferred intervals. Consultation does not establish exhaustive GitHub activity. A missing coverage record means unimported. Unsupported actions, unresolved resources, interrupted searches and rate limits may leave gaps while verified rows remain available.

## REST collection

Use the workflow's environment-only GITHUB_TOKEN initially. Local authorized collection may use GH_TOKEN from an existing CLI authentication session. Never paste a token into a file, URL or public log.

```sh
npm run timeline:sync -- --from 2026-11-01 --to 2026-11-30
npm run timeline:sync -- --recent
npm run timeline:validate
```

The explicit interval is inclusive in America/Sao_Paulo. Routine `--recent` processes through yesterday after 08:00 local, or through the day before yesterday before that time. Each source prioritizes the latest eligible missing day and also recovers its oldest pending contiguous earlier interval within one calendar month. Events collects both selections in one bounded feed poll while skipping settled dates. Completely processed days, including empty days and terminal source limits, are settled durably. Incomplete Search, transient failures, missing pages and identity conflicts remain pending. An expired Events feed window fills gaps in previous source coverage without replacing established consultation evidence. The collector uses exact UTC Search timestamp qualifiers and bounded Events pagination, and compares qualifying new push ranges to discover author-verified commits, including older commits. Poll and rate limit deadlines in `.timeline-state/` are optional; losing that cache does not reopen settled days.

### Owner history settings

In repository **Settings → Secrets and variables → Actions → Variables**, set these repository variables:

| Variable | Value |
| --- | --- |
| `TIMELINE_HISTORY_ENABLED` | `true` to enable backward Search and legacy evidence recovery; `false` or absent to pause it |
| `TIMELINE_HISTORY_FROM` | Inclusive local date between `2013-11-22` and the latest eligible day; required when enabled |

With history enabled, after forward work is settled and quota permits, each run consults one newest missing historical Search slice within a calendar month. The same run can consult matching Search or Events records for a legacy day, retain every relevant returned record and merge eligible discoveries. It selects up to 12 remaining legacy actions for complementary detail lookups, grouping additional eligible actions on the same resource. Recovery leaves ordinary settled source days intact and records independent attempts/status per logical ID and completed or pending source-day consultations. A later batch skips completed consultations even after a restart. Disabled history preserves progress and the daily collection continues. The date is also the public display floor even while disabled. Raising it hides older rows and monthly assets from the public view while retaining canonical Git objects. Lowering it makes retained visible rows available again, and clearing it while disabled restores all otherwise eligible dates. Dispatch the workflow on main after changing variables or wait for the morning schedule. Example local equivalent:

```sh
TIMELINE_HISTORY_ENABLED=true TIMELINE_HISTORY_FROM=2020-01-15 npm run timeline:sync -- --recent
TIMELINE_HISTORY_ENABLED=false TIMELINE_HISTORY_FROM=2020-01-15 npm run timeline:sync -- --recent
TIMELINE_HISTORY_ENABLED=false TIMELINE_HISTORY_FROM= npm run timeline:sync -- --recent
```

Invalid settings retain the previous public window while daily collection can still persist independently. Correct the variables before publication. For sync, exit status 0 indicates success (possibly with known terminal limitations), 2 indicates incomplete acquisition with valid partial progress, 3 indicates invalid history settings, and 1 indicates a fatal operation failure. Inspect per-source coverage and retry after poll/rate limits expire. Explicit targeted synchronization and manual archive imports are independent of the toggle and floor.

#### History from 2021

The maintainer's chosen floor is `TIMELINE_HISTORY_FROM=2021-01-01` (decided on 2026-12-23). Publication uses the floor only when the repository variables are set, which is an owner action:

```sh
gh variable set TIMELINE_HISTORY_ENABLED --body true
gh variable set TIMELINE_HISTORY_FROM --body 2021-01-01
```

The daily workflow alone fills about one calendar month per run, so roughly 70 runs would reach 2021. To fill faster, run the same synchronization locally with the maintainer's authenticated CLI session. Each run consults the newest missing historical Search slice (at most one calendar month) only after forward days are settled and no rate limit deadline is pending, and also runs one legacy recovery batch of up to 12 actions. The run prints no remaining slice count: progress is the `rest-search` entry of `collector.settled` in `timeline-data/manifest.json`, and the backward fill is complete when it is a single range starting on or before the floor.

```sh
export GH_TOKEN="$(gh auth token)" TIMELINE_HISTORY_ENABLED=true TIMELINE_HISTORY_FROM=2021-01-01
until jq -e '.collector.settled["rest-search"] | length == 1 and .[0].from <= "2021-01-01"' timeline-data/manifest.json > /dev/null; do
  npm run timeline:sync -- --recent; status=$?
  case $status in
    0) sleep 5 ;;
    2) reset=$(jq -r '[.retryAt // 0, .publicRetryAt // 0] | max / 1000 | floor' .timeline-state/state.json 2>/dev/null || echo 0)
       wait=$(( reset + 60 - $(date +%s) )); sleep $(( wait > 900 ? wait : 900 )) ;;
    *) break ;;
  esac
done
npm run timeline:context
```

Exit status 2 means a rate limit or transient failure left valid partial progress: wait and run again. If status 2 keeps repeating without the `rest-search` range moving back, interrupt the loop and inspect the manifest coverage for a day that stays `partial`. Status 3 (invalid settings) or 1 (fatal failure) stops the loop for inspection. Search allows 30 authenticated requests per minute and the core API 5,000 per hour; their deadline is saved as `retryAt` in `.timeline-state/state.json`, and while it is pending a run skips history and makes no progress. Each merged PR found by Search also needs its detail fetched anonymously to prove it is public, and anonymous requests are limited to 60 per hour per IP address; this is usually what bounds a fill. Their reset time is saved as `publicRetryAt` next to `retryAt`, and the next run in the same checkout makes no anonymous request before it. History is not skipped while only `publicRetryAt` is pending, so a run inside that window can leave a few days `partial` until a later run. After status 2 the loop sleeps until the later of the two saved deadlines plus 60 seconds, and never less than 900 seconds. The number of `missing` values in `legacySources` shows legacy recovery progress; it can stay above zero after the backward fill because unavailable resources are retried on later runs until they become terminal.

`npm run timeline:context` then captures pending event detail and repository metadata. Repeat it until it exits 0; exit status 2 means a rate limit or transient failure, so run it again later. Its repository checks are anonymous and limited to 60 requests per hour per IP address (the deadline is saved as `publicRetryAt` in `.timeline-state/state.json` in the same way, and the next run makes no anonymous request before it), and about 69 public repositories received the maintainer's commits or PRs since 2021, so this step needs more than one hour. Run `npm run timeline:validate` before committing, and commit the data in reviewable steps (for example one commit per filled year).

For a legacy checkout, run `npm run timeline:migrate` before validation or collection. This offline operation composes the version 1 and 2 migrations with the version 3 to 4 migration and preserves active monthly objects and acquisition evidence. Version 2 `collector.checkpoints` (UTC instants) are replaced by `collector.recentFrom` (the first forward civil day), `collector.settled` (source-specific inclusive date ranges), and retained `collector.exclusions`. Version 3 stores `window: { from, through }` and `recentThrough` separately. Version 4 adds the source indexes and legacy recovery metadata described below. The public version 1 manifest includes only public fields and the persisted window and recent freshness. Preparation filters boundary months, recalculates public digests and omits hidden dates. Repeating migration is a no-op. A historical import or removal may change dataset lastUpdated while recentThrough remains unchanged.

## Original public evidence and offline analysis

The canonical version 4 manifest references two independent content-addressed pools within the same transaction.

- `timeline-data/objects/<sha256>.json` contains the materialized normalized monthly timeline, including the initial legacy facts.
- `timeline-data/source-objects/<sha256>.json` contains each complete relevant source JSON object exactly once per content digest, except the `patch` field of each object entry in a top-level `files` array (commit details and push comparisons), which is removed before hashing; file name, status, additions, deletions, changes and every other field are kept, and a diff is fetched on demand with `gh api repos/{owner}/{repo}/commits/{sha}`. Objects stored before this rule may still hold `patch` and remain valid. Object keys are deterministically ordered for hashing; numeric tokens that cannot round-trip through JavaScript numbers are retained losslessly and cannot serve as unsafe normalized numeric identifiers.
- `timeline-data/source-indexes/<sha256>.json` contains the capture entries for a civil month. `sourceIndexes` in the manifest maps month to digest. Each entry has source, scoped identity, action day, actual capture timestamp, kind (`original`, `detail`, `comparison`, `later-recovery`), raw digest, associated normalized projections, and optional suppression/retry flags. Repeated identical captures in the same scope retain the earliest observation; changed public payloads have separate digests. GH Archive BigQuery captures represent the exported table rows and payload values.
- `legacySources` maps hashed legacy event IDs to `missing`, `recovered`, or `unavailable`. `legacyAttempts` records last attempts for unresolved IDs so a persistently failing resource cannot monopolize the next batch. `analysisExclusions` stores hashed related-resource scopes for safe analysis filtering. Optional `legacyRecovery: { settled, pending }` contains compact inclusive civil-day ranges per source for completed and retryable recovery consultations. Version 4 manifests without this field remain readable and migration leaves them unchanged until recovery records progress.
- Optional `context: { pending, unavailable, repositories, pendingRepositories? }` records inline context outcomes with SHA-256 keys: logical events whose capture failed transiently during synchronization, logical events established unavailable or ineligible with the time, repositories (numeric ID when known, otherwise the lowercased name) whose latest refresh found them unavailable, and, only when non-empty, repositories whose refresh failed transiently or was prevented by the rate limit. A pending event is cleared when a capture is associated with it, when its detail is established unavailable, or when it is no longer active. A successful refresh or an established unavailability clears a pending repository, and one no longer referenced by any active event is dropped. Manifests without this field remain byte-identical until a context outcome is recorded.

The initial migration preserves all 627 accepted rows with missing original evidence. It makes no network requests and creates no synthetic source objects. With history enabled and within the date floor, recovery retains all relevant available Search/Events records, including unprojected and suppressed evidence and discoveries in their actual historical month. The separate bounded batch applies to the remaining public anonymous resource details. A successful later capture uses its real observation timestamp and `later-recovery` provenance. Original historical payloads may never be available again. An unavailable resource becomes a terminal gap after feasible attempts, while transient failure is retryable. Manual archive import can still add matching original evidence later. New daily records are retained regardless of the history toggle.

Use the local commands below, with no GitHub transport. The export emits JSON containing one copy of each eligible source record and its provenance, selected by source action day or associated action dates, plus normalized events and legacy evidence status. The display floor applies only to the website. Explicit removals always apply to the export. Raw records shared by removed and retained actions, and ambiguous related evidence, may be omitted entirely. The retained eligible timeline rows still appear in the export.

```sh
npm run --silent timeline:export -- --date 2026-11-30
npm run --silent timeline:export -- --month 2026-11
npm run --silent timeline:export -- --from 2026-11-01 --to 2026-12-19 > imports/evidence.json
npm run timeline:rebuild
```

Create the ignored `imports/` directory before redirecting an export there. Rebuild validates source digests and reconciles the preserved source-linked projections with accepted legacy and corrected facts, then prepares the public projection offline. Unprojected source evidence remains selectable for future analysis. Treat all source text as untrusted data. Raw records may include public comments, authors' public email fields and other contextual information; they stay in the versioned repository and outside site assets. HTTP headers, collector tokens and private authenticated detail responses must never enter the acervo. Measure growth with `du -sh timeline-data/source-objects timeline-data/source-indexes` after collection. At migration the original pool is empty; previously measured sample response sizes are documented in the ExecPlan.

## Inline context: details and repository cards

Rows can expand the subject's PR or issue description, comment or review text, full commit message or release notes, and every repository name opens a card with description, language, topics and stars. The text is derived offline from the acervo at projection time into `data/details/YYYY/YYYY-MM.json`, and the repository metadata into `data/repositories.json`; `timeline:rebuild`, `timeline:prepare` and `validate-public` cover both. Only text written by Renan (ID 6011616) is published, and the earliest captured text of each event stays frozen. Text is rendered as restricted Markdown without raw HTML or images, and only `https` links become links.

Daily synchronization captures context for the new events it accepts, retries pending captures, refreshes repository metadata for the repositories of the days it settled, and retries repositories whose refresh is pending even when no new activity touches them. A context failure never changes the synchronization exit status nor blocks publication; the CLI prints one `Context:` summary line. Stars and topics of repositories without recent activity can be stale; the card shows the collection date. Each refresh that returns a changed repository record stores a new source object of a few KB, so measure growth with `du -sh timeline-data/source-objects` from time to time.

Existing history needs a single local backfill with a token in the environment. Run it after merge, review the `timeline-data/` diff and commit it through the ordinary workflow:

```sh
GH_TOKEN=... npm run timeline:context
GH_TOKEN=... npm run timeline:context -- --from 2026-11-01 --to 2026-11-30
npm run timeline:validate
npm run timeline:prepare
git diff --stat -- timeline-data
```

The backfill selects accepted events of detail types that have no captured record and no recorded unavailability, plus referenced repositories without metadata, optionally limited to an inclusive civil interval. Each repository is first requested anonymously; that response is the metadata capture and confirms public scope. Event detail is then requested with the token only inside a confirmed public repository, and a record flagged private is never stored. Without a token the same procedure runs anonymously, at a much lower hourly quota. Events of the same resource, such as a PR opening and its merge, share one request. Captures for events whose legacy evidence is `missing` use `later-recovery` provenance and mark them `recovered`; a confirmed unavailable resource is recorded as a gap and is not requested again. It persists after each resource, so an interruption keeps completed work. The summary reports items captured, unavailable, not authored by the subject and pending, then repositories refreshed, unavailable and pending. Exit status 0 means nothing remains pending, 2 means items remain because of a rate limit or transient failures (run the same command again later to continue), and 1 is a fatal error. A run with nothing left to do makes no requests and changes no bytes. The current history needs about 26 anonymous and about 470 authenticated requests, within one authenticated hour. Until the backfill runs, cards show "Repository information unavailable" because the acervo holds no repository observations yet.

## GH Archive and manual BigQuery Sandbox

Automatic archive collection is currently unavailable. The bounded hourly probes did not corroborate known public occurrences for PR #468 or the second tested date, and historic Timeline API records lacked modern official event identity and demonstrated different timestamp representations. The public ClickHouse mirror lacks the required original identifiers and payload. No authorized no-billing BigQuery project or runner credentials were available to verify actual schema, quota and bounded API execution. Automatic historical Search continues while archive enrichment uses the manual procedure below. The [GH Archive documentation](https://www.gharchive.org/) describes hourly and BigQuery sources; [BigQuery Sandbox](https://docs.cloud.google.com/bigquery/docs/sandbox) describes the no-billing option. No worldwide month download or paid service is required.



```sh
npm run timeline:query -- --month 2026-11
```

This prints SQL without running a cloud query. Confirm the actual schema of the monthly UTC table and the adjacent day partition using BigQuery table details before execution. For November 2026 the SQL covers 2026-11-01T03:00:00Z inclusive to 2026-12-01T03:00:00Z exclusive. Check actor IDs, repository IDs, payload and timestamp types. The query selects the full available row envelope; confirm compatible column names, order and types across both tables. BigQuery exports are captured as source-export records, with their actual import time. Legacy pre-2015 Timeline API records require separately verified schema support.

In BigQuery Sandbox, review current free quota and retention limits. Use the query validator or dry run to record estimated bytes, compare with available free quota, set maximum bytes billed when supported, and obtain maintainer authorization before executing any large or potentially chargeable query. Do not enable billing or provision credentials for this project. Export the complete result as JSON or NDJSON to a local ignored path. Record the query and export SHA-256, table/schema verification, actual query bounds, estimated bytes, authorization and exported record count. A truncated export is not complete.

```sh
npm run timeline:import -- --file ./imports/2026-11.ndjson --source gharchive
npm run timeline:import -- --file ./imports/2026-11.ndjson --source gharchive --month 2026-11
npm run timeline:sync -- --from 2026-11-01 --to 2026-11-30
npm run timeline:sync -- --recent
```

Use the first form for samples or partial batches, the second only for a complete successful monthly export (including a genuinely empty export). Keep the bulk export file local; eligible complete records are retained in the acervo. Import accepts bounded 64 MiB JSON arrays or NDJSON and limits individual NDJSON lines. A larger export can be imported in partial batches, with full coverage declared only after the complete export can be validated as such. Invalid records leave partial coverage and may return failure; repeat with a corrected export. Validate actual sample identities and source scope, separately verify author-based merged PRs, compare archive and REST overlaps and document discrepancies. Historical expansion should proceed in monthly batches toward 2013-11-22.

## First publication and subsequent deployment

Integrate the approved implementation on main, configure GitHub Pages source to GitHub Actions with owner approval, and confirm repository license and workflow permissions. The production workflow is restricted to main, scheduled daily at 08:17 America/Sao_Paulo and available through `workflow_dispatch` and main pushes. GitHub schedules may run late or be disabled after 60 days of inactivity in a public repository. Standard GitHub-hosted runners for public repositories are [free](https://docs.github.com/en/actions/concepts/billing-and-usage).

```sh
npm run timeline:validate
npm run verify
```

The workflow persists validated additions and day progress even with incomplete acquisition. The resulting coherent snapshot is eligible for first publication without archive evidence or restored legacy originals. Invalid requested history settings block publication until corrected, and invalid canonical data, failed Git persistence or invalid public files prevent deployment. The build checks out the exact persisted commit and validates the prepared and built public data; the deployment job records the snapshot commit, built manifest SHA-256, Pages URL, run ID and UTC completion time in that run's summary. An incomplete acquisition is reported even if the valid partial or manually corrected snapshot was deployed. A bot push with GITHUB_TOKEN does not trigger another workflow. If branch protection prevents a direct update, use the ordinary authorized reviewed change mechanism. Start with the workflow GITHUB_TOKEN; verify actual endpoint access and rate limits before expanding credential permissions.

To verify a successful deployment:

1. Inspect the run with `gh run view RUN_ID --repo renanfranca/github-timeline`. Confirm the official deployment step succeeded and read the exact commit, manifest SHA-256, Pages URL and completion time. The triggering commit can differ from the built commit.
2. Download the run's `github-pages` artifact to a temporary directory with `gh run download RUN_ID --name github-pages --dir DIRECTORY`. Verify the SHA-256 of its extracted `data/manifest.json` and the anonymous deployed manifest against the build summary. If a newer deployment exists, identify the matching run and artifact.
3. Check out the recorded commit in a temporary worktree, install locked dependencies, run `npm run timeline:validate` and `npm run timeline:prepare`, then use `npx --no-install tsx scripts/timeline/cli.ts validate-public` to compare the exact projection with the observed digest.
4. Verify anonymous access to the English and Portuguese routes on desktop and mobile, current date settings, public monthly assets, relative URLs, PR #468 if visible, filtering and theme controls. Record actual deployment evidence before claiming publication.

## Recovery and privacy

The canonical manifest references immutable monthly objects and source indexes by SHA-256; indexes reference immutable original JSON objects. Snapshot writes hold a Linux advisory lock (util-linux flock), stage objects and atomically replace the manifest after validation. The kernel releases the lock on process exit. Do not delete the ignored lock file during acquisition. Preparation or the next synchronization recovers from the active manifest and prunes unreachable objects. An invalid active snapshot stops the build; restore a known valid authorized commit and retry. Never force-push.

Accepted historical records remain stored even if their original links later stop working. To remove a particular activity, inspect its logical `id` in the relevant active monthly object referenced in `timeline-data/manifest.json`. Run:

```sh
npm run timeline:remove -- --id 'repo:42:pr_opened:7'
npm run timeline:validate
npm run timeline:prepare
git diff -- timeline-data
```

Use the actual selected ID in place of the example. The command operates offline and removes the selected logical event from the active timeline and supported analysis, retaining acquisition coverage, other timeline records and all original JSON in Git. A durable hashed exclusion prevents restoration across subsequent imports, rebuild and synchronization, even after losing the polling cache. A shared official occurrence or a stable action corroborated by repository name, resource, type, action timestamp and participant can connect a provisional identity to a numeric repository. The accepted facts and source associations are preserved when the numeric identity becomes known. Exclusions include scoped evidence hashes and can bind a provisional removal to a numeric identity; distinct known numeric repositories remain independent even with the same name. Older exact exclusions remain valid and retained source projections can supplement them with corroborating hashes when available. Repeating a removed ID succeeds without changes; an unknown ID fails. Review and commit the corrected snapshot through the authorized publication workflow.

For a privacy incident, verify the corrected active dataset and authorized deployment. Past Git commits, previous Actions artifacts, deployment caches and third-party copies may retain removed metadata. If earlier objects, artifacts or caches require remediation, identify the affected commits and artifact/run IDs, coordinate repository-owner authorization for destructive cleanup and confirm the resulting public site. Follow GitHub's supported sensitive-data removal process for historic Git objects when authorized. Do not force-push or weaken branch protection within this workflow.

## Development tool advisories

The prescribed VitePress 1.6.4/Vite 5 and Vitest 3 baseline has npm audit advisories affecting development tooling. Use loopback-only development and preview servers, run tests in trusted workspaces and keep the deployed site static. Review compatible upgrades as they become available.
