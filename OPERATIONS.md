# Timeline operations

## Data and limits

The collector verifies the fixed public identity renanfranca (ID 6011616), repository visibility and public resources before first acquisition. Known logical actions reuse their stored facts and may gain source provenance. The same UTC instants, civil dates in America/Sao_Paulo, IDs and versioned schemas are used by collection and rendering. The REST Events source is delayed and limited to 30 days and 300 records. Search relies on public indexed objects, a 1,000-result cap per query and default-branch commit search. It cannot establish exhaustive activity or every historic transition. Merged PRs authored by Renan are searched separately from actor-driven archive collection.

Coverage is recorded for each source, including consulted, partial and deferred intervals. Consultation does not establish exhaustive GitHub activity. A missing coverage record means unimported. Unsupported actions, unresolved resources, interrupted searches and rate limits may leave gaps while verified rows remain available.

## REST collection

Use the workflow's environment-only GITHUB_TOKEN initially. Local authorized collection may use GH_TOKEN from an existing CLI authentication session. Never paste a token into a file, URL or public log.

```sh
npm run timeline:sync -- --from 2026-11-01 --to 2026-11-30
npm run timeline:sync -- --recent
npm run timeline:validate
```

The explicit interval is inclusive in America/Sao_Paulo. Routine `--recent` processes through yesterday after 08:00 local, or through the day before yesterday before that time. Each source selects its oldest pending contiguous interval within one calendar month. Completely processed days, including empty days and terminal source limits, are settled durably. Incomplete Search, transient failures, missing pages and identity conflicts remain pending. The collector uses exact UTC Search timestamp qualifiers and bounded Events pagination, and compares qualifying new push ranges to discover author-verified commits, including older commits. Poll and rate limit deadlines in `.timeline-state/` are optional; losing that cache does not reopen settled days.

### Owner history settings

In repository **Settings → Secrets and variables → Actions → Variables**, set these repository variables:

| Variable | Value |
| --- | --- |
| `TIMELINE_HISTORY_ENABLED` | `true` to enable backward Search; `false` or absent to pause it |
| `TIMELINE_HISTORY_FROM` | Inclusive local date between `2013-11-22` and the latest eligible day; required when enabled |

With history enabled, after forward work is settled and quota permits, each run consults one newest missing historical Search slice within a calendar month. Disabled history preserves progress and the daily collection continues. The date is also the public display floor even while disabled. Raising it hides older rows and monthly assets from the public view while retaining canonical Git objects. Lowering it makes retained visible rows available again, and clearing it while disabled restores all otherwise eligible dates. Dispatch the workflow on main after changing variables or wait for the morning schedule. Example local equivalent:

```sh
TIMELINE_HISTORY_ENABLED=true TIMELINE_HISTORY_FROM=2020-01-15 npm run timeline:sync -- --recent
TIMELINE_HISTORY_ENABLED=false TIMELINE_HISTORY_FROM=2020-01-15 npm run timeline:sync -- --recent
TIMELINE_HISTORY_ENABLED=false TIMELINE_HISTORY_FROM= npm run timeline:sync -- --recent
```

Invalid settings retain the previous public window while daily collection can still persist independently. Correct the variables before publication. For sync, exit status 0 indicates success (possibly with known terminal limitations), 2 indicates incomplete acquisition with valid partial progress, 3 indicates invalid history settings, and 1 indicates a fatal operation failure. Inspect per-source coverage and retry after poll/rate limits expire. Explicit targeted synchronization and manual archive imports are independent of the toggle and floor.

For a legacy checkout, run `npm run timeline:migrate` before validation or collection. This offline operation composes the version 1 migration with the version 2 to 3 migration and preserves active monthly objects and acquisition evidence. Version 2 `collector.checkpoints` (UTC instants) are replaced by `collector.recentFrom` (the first forward civil day), `collector.settled` (source-specific inclusive date ranges), and retained `collector.exclusions`. Version 3 stores `window: { from, through }` and `recentThrough` separately. The public version 1 manifest includes only public fields and the persisted window and recent freshness. Preparation filters boundary months, recalculates public digests and omits hidden dates. Repeating migration is a no-op. A historical import or removal may change dataset lastUpdated while recentThrough remains unchanged.

## GH Archive and manual BigQuery Sandbox

Automatic archive collection is currently unavailable. The bounded hourly probes did not corroborate known public occurrences for PR #468 or the second tested date, and historic Timeline API records lacked modern official event identity and demonstrated different timestamp representations. The public ClickHouse mirror lacks the required original identifiers and payload. No authorized no-billing BigQuery project or runner credentials were available to verify actual schema, quota and bounded API execution. Automatic historical Search continues while archive enrichment uses the manual procedure below. The [GH Archive documentation](https://www.gharchive.org/) describes hourly and BigQuery sources; [BigQuery Sandbox](https://docs.cloud.google.com/bigquery/docs/sandbox) describes the no-billing option. No worldwide month download or paid service is required.



```sh
npm run timeline:query -- --month 2026-11
```

This prints SQL without running a cloud query. Confirm the actual schema of the monthly UTC table and the adjacent day partition using BigQuery table details before execution. For November 2026 the SQL covers 2026-11-01T03:00:00Z inclusive to 2026-12-01T03:00:00Z exclusive. Check actor IDs, repository IDs, payload and timestamp types. Legacy pre-2015 Timeline API records require separately verified schema support.

In BigQuery Sandbox, review current free quota and retention limits. Use the query validator or dry run to record estimated bytes, compare with available free quota, set maximum bytes billed when supported, and obtain maintainer authorization before executing any large or potentially chargeable query. Do not enable billing or provision credentials for this project. Export the complete result as JSON or NDJSON to a local ignored path. Record the query and export SHA-256, table/schema verification, actual query bounds, estimated bytes, authorization and exported record count. A truncated export is not complete.

```sh
npm run timeline:import -- --file ./imports/2026-11.ndjson --source gharchive
npm run timeline:import -- --file ./imports/2026-11.ndjson --source gharchive --month 2026-11
npm run timeline:sync -- --from 2026-11-01 --to 2026-11-30
npm run timeline:sync -- --recent
```

Use the first form for samples or partial batches, the second only for a complete successful monthly export (including a genuinely empty export). Keep raw files local. Import accepts bounded 64 MiB JSON arrays or NDJSON and limits individual NDJSON lines. A larger export can be imported in partial batches, with full coverage declared only after the complete export can be validated as such. Invalid records leave partial coverage and may return failure; repeat with a corrected export. Validate actual sample records against public GitHub resources, separately verify author-based merged PRs, compare archive and REST overlaps and document discrepancies. Historical expansion should proceed in monthly batches toward 2013-11-22.

## First publication and subsequent deployment

Integrate the approved implementation on main, configure GitHub Pages source to GitHub Actions with owner approval, and confirm repository license and workflow permissions. The production workflow is restricted to main, scheduled daily at 08:17 America/Sao_Paulo and available through `workflow_dispatch` and main pushes. GitHub schedules may run late or be disabled after 60 days of inactivity in a public repository. Standard GitHub-hosted runners for public repositories are [free](https://docs.github.com/en/actions/concepts/billing-and-usage).

```sh
npm run timeline:validate
npm run verify
```

The workflow persists validated additions and day progress even with incomplete acquisition. The resulting coherent snapshot is eligible for first publication without archive evidence. Invalid requested history settings block publication until corrected, and invalid canonical data, failed Git persistence or invalid public files prevent deployment. The build checks out the exact persisted commit and validates the prepared and built public data; the deployment job records the snapshot commit, built manifest SHA-256, Pages URL, run ID and UTC completion time in that run's summary. An incomplete acquisition is reported even if the valid partial or manually corrected snapshot was deployed. A bot push with GITHUB_TOKEN does not trigger another workflow. If branch protection prevents a direct update, use the ordinary authorized reviewed change mechanism. Start with the workflow GITHUB_TOKEN; verify actual endpoint access and rate limits before expanding credential permissions.

To verify a successful deployment:

1. Inspect the run with `gh run view RUN_ID --repo renanfranca/github-timeline`. Confirm the official deployment step succeeded and read the exact commit, manifest SHA-256, Pages URL and completion time. The triggering commit can differ from the built commit.
2. Download the run's `github-pages` artifact to a temporary directory with `gh run download RUN_ID --name github-pages --dir DIRECTORY`. Verify the SHA-256 of its extracted `data/manifest.json` and the anonymous deployed manifest against the build summary. If a newer deployment exists, identify the matching run and artifact.
3. Check out the recorded commit in a temporary worktree, install locked dependencies, run `npm run timeline:validate` and `npm run timeline:prepare`, then use `npx --no-install tsx scripts/timeline/cli.ts validate-public` to compare the exact projection with the observed digest.
4. Verify anonymous access to the English and Portuguese routes on desktop and mobile, current date settings, public monthly assets, relative URLs, PR #468 if visible, filtering and theme controls. Record actual deployment evidence before claiming publication.

## Recovery and privacy

The canonical manifest references immutable monthly objects by SHA-256. Snapshot writes hold a Linux advisory lock (util-linux flock), stage objects and atomically replace the manifest after validation. The kernel releases the lock on process exit. Do not delete the ignored lock file during acquisition. Preparation or the next synchronization recovers from the active manifest and prunes unreachable objects. An invalid active snapshot stops the build; restore a known valid authorized commit and retry. Never force-push.

Accepted historical records remain stored even if their original links later stop working. To remove a particular activity, inspect its logical `id` in the relevant active monthly object referenced in `timeline-data/manifest.json`. Run:

```sh
npm run timeline:remove -- --id 'repo:42:pr_opened:7'
npm run timeline:validate
npm run timeline:prepare
git diff -- timeline-data
```

Use the actual selected ID in place of the example. The command operates offline and removes only that logical event, retaining acquisition coverage and the other records. A durable hashed exclusion prevents restoration across subsequent imports and synchronization, even after losing the polling cache. Repeating a removed ID succeeds without changes; an unknown ID fails. Review and commit the corrected snapshot through the authorized publication workflow.

For a privacy incident, verify the corrected active dataset and authorized deployment. Past Git commits, previous Actions artifacts, deployment caches and third-party copies may retain removed metadata. If earlier objects, artifacts or caches require remediation, identify the affected commits and artifact/run IDs, coordinate repository-owner authorization for destructive cleanup and confirm the resulting public site. Follow GitHub's supported sensitive-data removal process for historic Git objects when authorized. Do not force-push or weaken branch protection within this workflow.

## Development tool advisories

The prescribed VitePress 1.6.4/Vite 5 and Vitest 3 baseline has npm audit advisories affecting development tooling. Use loopback-only development and preview servers, run tests in trusted workspaces and keep the deployed site static. Review compatible upgrades as they become available.
