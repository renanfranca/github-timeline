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

The explicit interval is inclusive in the timeline's civil time zone. Recent collection resumes independently for REST Search and REST Events from their durable UTC checkpoints in the canonical manifest, with 48 hours of overlap. A source without a checkpoint initially consults the available recent 30 days. Search recovers longer interrupted intervals where supported; Events reports gaps outside its feed capacity. Partial boundary days are recorded separately from complete consultation. Poll and rate limit information in `.timeline-state/` is optional; losing that cache does not reset durable progress. A nonzero exit identifies incomplete acquisition. Verified additions, coverage and successfully completed source checkpoints remain in the validated snapshot. Inspect manifest coverage, retry deferred windows after the poll/rate limit expires, and reconcile longer gaps from a verified archive export. A successful command may still have source limitations.

For a legacy checkout, run `npm run timeline:migrate` before validation or collection. This offline operation preserves active monthly objects and source evidence, removes legacy visibility coverage and seeds the conservative Search checkpoint. Repeating it makes no material change. The canonical manifest uses `storageVersion: 2` and collector-only `checkpoints` and `exclusions`; the public projection remains version 1.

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
- The actual PR verification or a documented current visibility exception, current public-resource privacy review, verification time, and maintainer approval with `approval.by`, `approval.at` and `approval.novemberDigest` for the active November object. The approval covers the November evidence and digest; later changes to December or source checkpoints do not invalidate it.

Use the actual file digests and observed values. Do not use test evidence, sample exports or manufactured content. Before the first release, a change to the approved November object requires refreshing approval against the new validated data.

```sh
npm run timeline:validate -- --release
npm run verify
```

Until real evidence exists, the release check fails while ordinary validation may pass. Integrate the approved implementation and evidence on the authorized production branch, configure GitHub Pages source to GitHub Actions with owner approval, and confirm repository license and workflow permissions. The production workflow is restricted to main, scheduled at 17 minutes after every sixth UTC hour and available through workflow_dispatch. GitHub schedules may run late or be disabled after 60 days of inactivity in a public repository.

The publishing workflow collects first, validates the coherent snapshot and commits material changes even when acquisition is incomplete. Only after persistence does it check release eligibility. Missing evidence skips build and deployment, while invalid supplied evidence fails the gate. If eligible, the workflow validates the exact committed snapshot, prepares and verifies the public files against the active objects, then builds and deploys in the same run. An incomplete acquisition remains a workflow failure even if a valid partial or manually corrected snapshot is deployed. A bot push with GITHUB_TOKEN will not trigger another workflow. A protected branch may require a reviewed data change mechanism; preserve protection and obtain authorization. Start with GITHUB_TOKEN; if actual workflow access is insufficient, document the endpoint and needed minimum permission before configuring another credential.

After successful first deployment the receipt job records `publication.runId` (the actual GitHub Actions run number ID), `publication.commit` (the 40-character deployed snapshot commit), `publication.manifestDigest` (SHA-256 of the exact built public manifest bytes), `publication.at` (UTC completion timestamp), and `publication.url` (the Pages deployment URL). A separately permissioned job commits the receipt only if the authorized branch still accepts the update. Later coherent snapshots, including explicit removal of an original sample, remain eligible under the recorded first publication.

If the deploy job succeeded but receipt recording failed, recover the receipt from the actual completed run:

1. Inspect the run with `gh run view RUN_ID --repo renanfranca/github-timeline`. Confirm the official deployment step succeeded. Read the exact snapshot commit and manifest SHA-256 from that run's build summary, and the actual Pages URL and completion time from its deployment job. The workflow's triggering commit can differ from the built snapshot commit.
2. Download that run's `github-pages` artifact to a temporary directory with `gh run download RUN_ID --name github-pages --dir DIRECTORY`. Inspect and extract the artifact tar there. Compute SHA-256 of its `data/manifest.json`; compare it with the build summary. Retrieve the deployed site's `data/manifest.json` anonymously and confirm its SHA-256 equals the same digest. If a later deployment changed it, establish the matching successful deployment and artifact evidence before proceeding.
3. Use a temporary Git worktree at the recorded deployed commit, install locked dependencies and run `npm run timeline:validate -- --release` and `npm run timeline:prepare`. Verify the prepared manifest against the artifact digest using `npx --no-install tsx scripts/timeline/cli.ts validate-public`.
4. In that worktree record the observed values using `npx --no-install tsx scripts/timeline/cli.ts record-publication --run-id RUN_ID --commit DEPLOYED_COMMIT --manifest-digest SHA256 --at UTC_TIMESTAMP --url PAGES_URL`. The command validates the checked-out commit, current approved evidence and prepared public manifest. It writes only the sanitized publication receipt.
5. Review the receipt against any concurrent main changes. If main advanced, integrate only the verified publication record into compatible release evidence on the authorized branch via the ordinary reviewed change process. Validate again and commit without overwriting concurrent history. If first deployment evidence cannot be established, keep publication pending.

Verify anonymous access to both the root and Portuguese calendar links, monthly public assets, filtering, local PR timestamps and native appearance controls. Workflow execution and deployed checks must be observed before claiming publication.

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
