# Timeline operations

## Data and limits

The collector verifies the fixed public identity renanfranca (ID 6011616), repository visibility and current public resources before merging candidates. The same UTC instants, civil dates in America/Sao_Paulo, IDs and versioned schemas are used by collection and rendering. The REST Events source is delayed and limited to 30 days and 300 records. Search relies on public indexed objects, a 1,000-result cap per query and default-branch commit search. It cannot establish exhaustive activity or every historic transition. Merged PRs authored by Renan are searched separately from actor-driven archive collection.

Coverage is recorded for each source, including consulted, partial and deferred intervals. Consultation does not establish exhaustive GitHub activity. A missing coverage record means unimported. Unsupported actions, unresolved resources, interrupted searches and rate limits may leave gaps while verified rows remain available.

## REST collection

Use the workflow's environment-only GITHUB_TOKEN initially. Local authorized collection may use GH_TOKEN from an existing CLI authentication session. Never paste a token into a file, URL or public log.

```sh
npm run timeline:sync -- --from 2026-11-01 --to 2026-11-30
npm run timeline:sync -- --recent
npm run timeline:validate
```

The interval is inclusive in the timeline's civil time zone. Recent collection overlaps 30 days and uses safe conditional and visibility progress in `.timeline-state/`. Missing state is recoverable: query again and reconcile by identity. A nonzero exit identifies incomplete acquisition. Exit 2 identifies a validated privacy correction alongside incomplete acquisition. Inspect manifest coverage, retry deferred windows after the poll/rate limit expires, and reconcile longer gaps from a verified archive export. A successful command may still have source limitations.

## GH Archive and manual BigQuery Sandbox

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

## First release evidence and publication

Before enabling publication, finish the real November export and comparisons, including PR #468 in Rede-ENois/enois-design-system if still public. Record sanitized evidence in `timeline-data/release-evidence.json` according to the runtime schema in `scripts/timeline/release.ts`. It includes:

- Query bounds and exact tables, actual schema confirmation, free quota and estimate, maximum bytes billed (or the actual reason it was unavailable), query/output SHA-256, complete record count and Renan's execution authorization.
- Normalized November archive events, excluded records, source discrepancies and resolution, independently compared archive IDs/URLs/action timestamps, and REST overlap count and reconciliation time.
- The actual PR verification or a documented current visibility exception, current public-resource privacy review, verification time, and maintainer approval with current manifest and November object digests.

Use the actual file digests and observed values. Do not use test evidence, sample exports or manufactured content. Before the first release, a change to the approved November object requires refreshing approval against the new validated data.

```sh
npm run timeline:validate -- --release
npm run verify
```

Until real evidence exists, the release check fails while ordinary validation may pass. Integrate the approved implementation and evidence on the authorized production branch, configure GitHub Pages source to GitHub Actions with owner approval, and confirm repository license and workflow permissions. The production workflow is restricted to main, scheduled at 17 minutes after every sixth UTC hour and available through workflow_dispatch. GitHub schedules may run late or be disabled after 60 days of inactivity in a public repository.

The publishing workflow checks evidence before collection, validates changes, commits material differences only, and builds the exact resulting commit for same-run Pages deployment. A bot push with GITHUB_TOKEN will not trigger another workflow. A protected branch may require a reviewed data change mechanism; preserve protection and obtain authorization. Start with GITHUB_TOKEN; if actual workflow access is insufficient, document the endpoint and needed minimum permission before configuring another credential.

After the first successful production deployment, record the observed workflow run ID, deployed commit, publication timestamp and verified URL in the evidence's publication record. This preserves the initial approval while permitting later confirmed privacy removals. Verify anonymous access to both the root and Portuguese calendar links, monthly public assets, filtering, local PR timestamps and native appearance controls. Workflow execution and deployed checks must be observed before claiming publication.

## Recovery and privacy

The canonical manifest references immutable monthly objects by SHA-256. Snapshot writes hold a Linux advisory lock (util-linux flock), stage objects and atomically replace the manifest after validation. The kernel releases the lock on process exit. Do not delete the ignored lock file during acquisition. Preparation or the next synchronization recovers from the active manifest and prunes unreachable objects. An invalid active snapshot stops the build; restore a known valid authorized commit and retry. Never force-push.

Synchronization periodically revalidates existing public rows in bounded batches. Confirmed unavailable resources are removed, while transient failures defer verification and preserve previously verified data with coverage gaps. If a privacy removal and unrelated acquisition failure occur together, the workflow can deploy the validated correction and report incomplete acquisition. The current snapshot and build omit removed resources; historic Git commits, prior Actions artifacts, deployed caches and third-party copies may still contain metadata.

For a confirmed privacy incident, inspect active dataset and public site, run revalidation, publish a validated corrected snapshot and verify removal. If earlier Git objects, artifacts or caches contain information requiring removal, coordinate repository-owner authorization for any destructive history or artifact remediation. Do not force-push or weaken branch protection.

## Development tool advisories

The prescribed VitePress 1.6.4/Vite 5 and Vitest 3 baseline has npm audit advisories affecting development tooling. Use loopback-only development and preview servers, run tests in trusted workspaces and keep the deployed site static. Review compatible upgrades as they become available.
