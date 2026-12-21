# Personal GitHub Activity Timeline

**Status:** Requirements approved on 2026-12-20 and revised with the maintainer's approval after review of the initial implementation. Daily collection, historical controls and first-publication eligibility are implemented and locally validated under [the approved ExecPlan](../execplans/daily-history-controls.md). Production validation remains pending.

**Source:** `handoff-codex-github-timeline.md` and the maintainer's subsequent decisions on localization, initial release coverage, the revised conditional GH Archive acquisition policy, licensing, incremental collection, persistent history, and maintainer-controlled removal. Public source-time eligibility, complete original public record retention, offline analysis, and one-time recovery of missing legacy originals are governed by the approved [public source acquisition plan](../execplans/public-source-acquisition.md).

## 1. Purpose and release scope

The site presents Renan França's public GitHub activity as a chronological sequence of individual events. GitHub's Contribution activity groups contributions by repository and activity type, making it difficult to reconstruct what happened on a particular day. The timeline must combine activity across personal and third-party repositories, including projects such as Seed4J, Seed4J CLI, JHipster, and Énóis, with links to the original public resources.

| Item | Decision |
| --- | --- |
| Repository | [renanfranca/github-timeline](https://github.com/renanfranca/github-timeline), public |
| Repository description | A personal, chronological timeline of my public GitHub activity. |
| Production URL | `https://renanfranca.github.io/github-timeline/` |
| Subject | GitHub login `renanfranca`, numeric user ID `6011616` |
| Account creation | `2013-11-22T16:03:44Z` |
| License | Apache License 2.0 (`Apache-2.0`) |
| Time zone | `America/Sao_Paulo` |
| UI languages | English (default), Brazilian Portuguese |
| Initial available history | November and December 2026, with recorded REST coverage |

The repository, account ID, and creation timestamp were verified through GitHub during initial specification preparation. The repository was empty at that time. The initial implementation now exists on `feat/personal-github-timeline`, including the Apache-2.0 license and a versioned REST-derived dataset of 627 events across November and December 2026. The revised collection and retention requirements apply to that implementation.

The first public release MUST use a coherent, validated projection of the available real public activity. The existing REST-derived snapshot qualifies for publication with its recorded coverage limitations. GH Archive import, including November 2026, is optional historical enrichment. Historical collection may expand toward the verified account creation date, with gaps documented throughout.

The application is a single-person static public site. It excludes arbitrary user lookup, multi-user accounts, visitor authentication, a hosted application backend, a database, and paid services required for normal operation. The versioned local acervo of original scoped public source records and previously accepted normalized facts is the authoritative evidence for activities, timeline derivation and future local analysis. Subsequent synchronization adds new verified events and recovers known acquisition gaps. Historical activity must remain available without repeatedly retrieving already acquired records. Publication uses the persisted eligible date window and preserves canonical history.

## 2. Public experience

### 2.1 Timeline

- The landing page MUST show a compact personal header, links to the GitHub profile and project, the timeline, period controls, and coverage information. The timeline should begin within the first viewport on desktop. Use the VitePress default theme and its visual tokens, navigation, typography, responsive layout, and light/dark appearance controls. Avoid a large hero, contribution graph, or repository summaries ahead of the timeline.
- Each row represents one logical activity, with a localized action label, time, repository name, and a source-backed title or factual label linking to the original public resource. Preserve source titles and commit summaries in their original language. Icons may supplement action labels. Color alone MUST NOT convey the action or state.
- Display events from all applicable repositories and activity types in a single sequence, grouped only by their local calendar day. Order by UTC instant descending, then stable logical event ID ascending for equal timestamps. Display local time in a 24-hour format and identify the time zone in the interface.
- The default period is the most recent month with recorded activity, based on the manifest. Stars and forks are hidden initially and can be selected explicitly. Visitors must be able to access a month containing only these types. An empty dataset must have an intelligible coverage state and usable period selection.
- Show the last successful dataset update, recent consultation-through civil date, and known source coverage discreetly. The configured lower display bound and latest eligible upper bound restrict all public data files and the visible selection. Explain dates hidden by settings, dates awaiting eligibility after the morning cutoff, and dates awaiting collection in both locales. Indicate stale recent synchronization, partial coverage, or unimported periods without implying that absence of a row proves absence of activity. An older successfully consulted period does not become stale merely because its data has been retained for a long time.
- Support desktop and Android-sized mobile screens without horizontal scrolling. Date controls, filters, event links, language selection, pagination or progressive loading, copy link, and retry actions must be keyboard operable and have accessible names. Screen readers must receive useful state updates. Use the theme's native appearance and contrast options.

### 2.2 Period and filter links

English is available at `/github-timeline/` and Brazilian Portuguese at `/github-timeline/pt/`. Use VitePress locale support and shared Vue timeline components. Both locales MUST offer the same features and use the same public data. Localize navigation, dates, event labels, filtering controls, errors, coverage descriptions, and accessible names. Set the document language appropriately. Switching language MUST preserve the current query parameters and selected period.

The period and all active filters MUST be represented in the URL, using query parameters compatible with static GitHub Pages hosting. The following public links MUST work directly, on refresh, and with browser Back/Forward navigation.

| Parameter or combination | Meaning |
| --- | --- |
| `?date=2026-11-30` | One local calendar day |
| `?month=2026-11` | One local calendar month |
| `?year=2026` | One local calendar year |
| `?from=2026-11-01&to=2026-11-30` | Inclusive local date interval |
| `?month=2026-11&type=pr_merged` | Period filtered by normalized activity type |
| `?month=2026-11&type=all` | All supported types, including forks and stars |
| `?month=2026-11&repo=seed4j%2Fseed4j` | Period filtered by full repository name |
| `?month=2026-11&q=seed` | Period filtered by case-insensitive title or displayed subject text |

Filters for type, repository, and title combine with the period and with one another. Each filter accepts one value. Omission of `type` hides forks and stars. An explicit type selects that activity, and `type=all` exposes every supported type. Visitors must be able to clear filters, expose the normally hidden activity types, navigate to the previous or next period, and copy a link to the current selection. Period selectors must remain usable when a selected month has no imported data. Period navigation retains the other filters. For an interval, navigation moves by the selected number of local calendar days.

A URL may select one period form. Conflicting period forms, malformed or impossible calendar dates, an incomplete or reversed interval, and unsupported type values MUST produce a localized, actionable validation message. A missing period alone uses the default period. A syntactically valid selection with no matching data remains a valid selection. Repository and title matching operate on stored activity, and a repository with no matches must yield an intelligible result. Filter changes update the URL without requiring a page reload. Browser history restores the corresponding selection.

### 2.3 Loading and coverage states

The initial rendering may use manifest metadata and a coherent loading state. Browser-only URL, fetch, and history APIs must be accessed in a VitePress SSR-compatible manner. A direct link MUST resolve to the requested filters after hydration without displaying a misleading result from a different period.

The browser MUST fetch only monthly data relevant to the selected period. Long intervals load progressively in reverse chronological order and may request more months as the visitor continues through results. Filtering and search must apply to the entire requested interval as its files are loaded. Clearly indicate results that are still loading or incomplete. A stale request must never replace the results of a newer selection.

Distinguish the following states, including combinations within a multi-month selection.

- Loading or partially loaded results, with usable progress feedback.
- Failed manifest or monthly file retrieval, with a retry action and a truthful indication of missing results.
- No recorded events in a successfully consulted period.
- No matches for active filters in the loaded, consulted data.
- Unimported period, including months that have no coverage record.
- Partial coverage due to source limitations, interrupted collection, or known gaps, with any available matching events still displayed.
- Dates hidden by the configured display floor, or dates beyond the persisted eligible window, including the ineligible current day. Clip coverage and monthly requests to the visible window.

Successful consultation is evidence of what the identified sources returned, within their stated limitations. It is insufficient evidence of all possible GitHub activity.

## 3. Event eligibility, semantics, and identity

The unit of publication is a validated logical event related to `renanfranca`. Use numeric GitHub user IDs wherever available, checking the resolved account through `GET /users/renanfranca`. For historical records without a numeric ID, accept login-based evidence only when it can be reconciled with the account identity. A conflicting actor ID takes precedence over a matching login. Preserve the distinction between the person performing an action and the person whose authored work was accepted.

An activity qualifies if Renan performed the action, authored the commit, or authored a PR that was merged by another person. Ordinary third-party activity in a repository merely owned by or associated with Renan is outside the timeline. Include the following supported event families when verified source evidence is available.

| Normalized type(s) | Required semantics |
| --- | --- |
| `pr_opened`, `pr_merged`, `pr_closed`, `pr_reopened` | Actual opening, merge, closure without merge, or reopening. Support Renan's merge of another author's PR and another maintainer's merge of Renan's PR. |
| `review` | Submitted review, with the review ID and publicly available review outcome where present. |
| `review_comment` | Renan's comment on a PR review, with its stable comment ID and link. |
| `issue_opened`, `issue_closed`, `issue_reopened` | Issue opened, closed, or reopened by Renan, with the action timestamp. |
| `issue_comment` | Renan's comment on an issue or PR conversation, with its stable comment ID and link. |
| `commit` | Commit authored by Renan, identified by repository and SHA. Use the actual authored timestamp and publicly verified commit subject and link. |
| `push` | Renan's push action at the source event timestamp, with the ref and available before/head SHAs. |
| `release` | Renan's release action, with the actual action timestamp and a verified release reference when available. |
| `ref_created`, `ref_deleted` | Renan's creation or removal of a repository, branch, or tag when supported and verifiable, with resource kind and ref where applicable. |
| `fork`, `star` | Renan's fork or star action using the actual source timestamp. Hidden by default. |

In particular, a PR authored by Renan and merged by another person MUST generate a `pr_merged` event attributed to the actual merger, with the relationship identifying that Renan's PR was accepted. Use a localized label identifying the acceptance of Renan's PR. When Renan performs the merge, the label must identify that action correctly. Obtain the real `merged_at`, author, and merger from the PR detail when source data is insufficient. A PR currently marked open or closed without a known merge cannot establish that a merge occurred. The `updated_at` timestamp is not an action timestamp for a merge, close, or reopen.

Opening and merging a PR must be preserved as two logical events even if the same source query returns both. Search results and archived actions for a single merge must reconcile to one event. Repeated closes and reopens are separate actions when supported by distinct source evidence.

A push and a commit describe different activity. A `PushEvent` without a commit list provides no reliable commit count, commit message, or proof of authorship. The push can still appear with its known ref and before/head SHAs and a factual label. For qualifying new pushes with distinct nonzero before/head SHAs, the collector uses the official comparison endpoint in bounded pages to discover authorship-verified commits, including commits authored on earlier days. Incomplete comparison remains retryable; inherent range/capacity limitations are recorded. Commit rows require a verified SHA and author. Repeated pushes involving the same repository and SHA must not create duplicate commit rows. Distinct pushes remain distinct events.

Use actual source-backed resource links when available. A verified historical action may link to its source-backed repository and clearly identify the action when its resource link or title is unavailable. Public source evidence of an activity is sufficient to retain it even when the resource has since become private, deleted or inaccessible. Persist the source-backed resource link and subject for accepted historical events, recognizing that the original link can later become unavailable. Never fabricate a title, timestamp, URL, action, person, or count. Use a factual generic label when the event can be established and its title is unavailable. Unsupported event types and unresolvable data must not be silently converted into another event type.

## 4. Public data contract and persistence

### 4.1 Model and partitioning

Use a TypeScript discriminated union of stable normalized event types, with runtime schema validation at ingestion and reading boundaries. The public model MUST carry the following when applicable.

- Stable logical event ID and original identifiers attributed to their sources.
- A normalized type, valid ISO 8601 UTC action timestamp, corresponding local calendar date, and source provenance.
- The actor's public identity and relationship to Renan. Preserve the relevant PR or commit author where distinct from the actor.
- The repository's full name and stable numeric ID when available.
- The relevant resource identifiers, such as PR or issue number, review or comment ID, commit SHA, release ID, or ref and available before/head SHAs.
- A validated original public URL and factual title or subject suitable for safe text rendering.

Persist complete relevant public source JSON objects and their provenance in the versioned local acervo. Retain source field names, nested values, descriptions, comments, titles and commit messages when present. Deduplicate identical content by SHA-256, retain distinct captured versions with actual observation time, and derive normalized events from the evidence while preserving previously accepted facts. Preserve numeric JSON precision, including numbers unsuitable for normalized identifier validation. Unsupported or unresolved related source records remain available through local analysis. Publish a versioned JSON manifest and monthly JSON event files under the VitePress public data directory, accessible at `data/manifest.json` and `data/YYYY/YYYY-MM.json` relative to the production base. Declare the schema version in the manifest and monthly files. The manifest identifies available months and filenames, normalized event counts, month coverage by acquisition source and time interval, last material successful update, and known gaps or incomplete acquisitions. A month with no events but successful source consultation can still have a coverage record. A month without an acquisition record is unimported. Coverage reflects acquisition evidence and must never be inferred merely from the presence, age, or prior visibility verification of stored events. An unsupported schema version must produce a clear diagnostic and leave published snapshots intact.

Persist event instants in UTC. Derive day grouping and monthly partitions using IANA time zone `America/Sao_Paulo`, including historical daylight saving transitions. Use the same rules in collection and presentation. Interpret inclusive date ranges as the half-open interval from the start of the first local day to the start of the local day following the final date. Convert that interval to UTC for source collection. Retrieve sufficient boundary data and post-filter by the actual local interval to avoid losing or double-counting events at midnight or month boundaries.

Canonical storage uses `storageVersion: 4` with `collector.recentFrom` (civil date or null), `collector.settled` (source-specific compact inclusive day ranges), `collector.exclusions` (hashed identities), `window: { from, through }` (each a civil date or null), and `recentThrough` (latest contiguous daily consultation date or null). The manifest additionally maps civil months to content-addressed `sourceIndexes` and records `legacySources`, `legacyAttempts` and `analysisExclusions`. Source indexes identify source, scoped record identity, day, actual capture time, kind, digest and associated normalized facts. Full relevant public JSON objects are stored under `timeline-data/source-objects/`; monthly source indexes live under `timeline-data/source-indexes/`. Public version 1 adds optional `window` and `recentThrough`. Generate the public projection from the committed window: omit out-of-range months, clip boundary rows, counts and coverage, and recompute their digest. Full in-range monthly bytes remain identical. Validate the exact projected manifest and every monthly asset, rejecting missing, altered and extra assets. A past import or removal may change lastUpdated while daily freshness remains independent.

The public JSON must contain normalized data only. The browser must not contain credentials or import collector adapters, Node filesystem APIs, or raw source payloads. VitePress build-time data loaders may serialize small manifest metadata. The complete event history MUST remain outside the JavaScript bundle.

### 4.2 Reconciliation and recovery guarantees

Canonical identity must reconcile equivalent events across sources using stable resource and event identifiers.

| Identity | Reconciliation rule |
| --- | --- |
| REST Events and GH Archive copies | Shared official GitHub event ID identifies the same event. |
| PR opened or merged | Repository numeric ID when available, PR number, and action identify the same opening or acceptance. |
| Issue opened | Repository identity, issue number, and opening action identify the same event. |
| Reviews and comments | Official review or comment ID, scoped to the resource and action as needed. |
| Commits | Repository identity and SHA. |
| Repeatable transitions and pushes | Distinct official event or transition identities, with source-backed evidence for equivalence. |

Use verified repository identity to handle renames. Preserve source provenance when reconciling records. Prefer action-specific timestamps and attribution from original source records, retrieving public complementary detail when necessary. An explicit, targeted correction supported by authoritative evidence may move an event into another month. Update both affected months and the manifest together. Preserve distinct events even when their titles, times, and repositories match. Do not use title and date alone for deduplication. Record unresolved identity or data conflicts as incomplete acquisition evidence rather than inventing a match.

An import or synchronization merges newly validated events into the previous valid dataset. Look up candidates using their available stable event or resource identity before requesting object details. Reuse the stored normalized event, timestamp, subject, resource link, and verified attribution when the candidate identifies an already accepted logical event. Add newly established source provenance without fetching details again. A newly discovered logical action on an already known resource, such as the merge of a previously opened PR, requires evidence of that distinct action. If candidate identity or provenance cannot be determined safely from the incoming record and stored identities, retrieve only the details necessary to resolve it. Retry genuinely unresolved candidates and explicitly requested targeted corrections as needed. Ordinary synchronization and repeated imports MUST NOT re-enrich accepted historical events merely because they are encountered again.

For equivalent input, imports and synchronization must produce the same logical events, ordering, counts, and deterministic serialized data. They must be safe to retry and resume, including following partial failures and interrupted writes. A repeated import does not change the snapshot merely because the execution time changed. Update material dataset metadata when data or coverage changes. A partial sample imported after a successfully consulted historical period must not downgrade previously established coverage merely because the new input is a sample.

Stage and validate affected normalized objects, source objects, source indexes and manifest before committing a new coherent snapshot. Serialize competing writers and base updates on the latest valid state. A failed or interrupted write must not expose a manifest referring to a missing, invalid, or mixed-generation set of files. A recent API page must never replace the entire historical snapshot. Valid events and successful acquisition progress remain available after transient or partial acquisition failures. Retain and version validated additions and material coverage changes even when another source fails. Previously accepted events remain in the dataset until the maintainer explicitly removes them through the targeted operation in Section 5.3. Track source-specific progress durably so unfinished windows can be retried without counting already acquired events twice.

When migrating the initial implementation's existing dataset, preserve every previously accepted event and its acquisition provenance. Discard the former `visibility` coverage records and visibility revalidation cursor/checkpoint state from the active data and collector, while retaining actual Events, Search, and GH Archive coverage. Migrate version 1 through version 2 compatibility, then replace version 2 UTC `collector.checkpoints` with `recentFrom` and source-specific settled days. Carry full Search consultation only through the day before the local checkpoint; mark a remaining partial boundary explicitly. Preserve prior Events limitations without granting unproven settlement. The baseline anchor is 2026-12-20 with Search settled through 2026-12-19. Repeat migration offline without changing monthly object bytes. Never infer a successfully consulted time interval from an event count or a visibility check. Migration to version 4 must preserve the existing logical identities, month partitioning, ordering, exclusions and previously acquired event counts. Mark all 627 legacy events with missing original source evidence without fabricating JSON. Rebuild and period export must operate offline using the source-linked projections and retained facts.

## 5. Collection interfaces and source coverage

Implement the collector within the project using Node.js and TypeScript. Keep domain rules for identity, normalization, time, filtering, and deduplication independent of REST, GH Archive, persistence, and the Vue UI. Use acquisition and import use cases with adapters around those external boundaries. Share the pure types and rules with the browser where needed. Keep the architecture specific to this personal timeline.

### 5.1 REST Events and Search

Retrieve recent public activity from `GET /users/renanfranca/events/public?per_page=100` using bounded pagination. Respect `X-Poll-Interval` and primary and secondary rate limits, keeping optional non-authoritative retry and poll deadlines even after a failure. Automatic collection does not use ETags or conditional responses. A cache deletion must not reopen settled days.

Events provides at most 300 recent events within 30 days and may be delayed. Stop pagination after reaching a day older than the earliest pending date, or at available capacity. Enrich only eligible unknown or unresolved actions; retain partial evidence where feed retention or capacity prevents full consultation. A terminal inherent source limit can settle a day with partial public coverage. A missing page, incomplete Search, transient comparison query failure or essential unresolved identity leaves affected days pending. Unavailable optional detail produces a factual fallback and coverage note when the action is identifiable, allowing the day to settle.

Routine `--recent` collection uses São Paulo civil days. At or after 08:00 local, yesterday is eligible; before 08:00, the day before yesterday is eligible. A fresh store persists the first eligible day as its daily anchor before transport. Each source independently prioritizes the latest eligible missing day and also recovers its oldest missing contiguous earlier interval within one calendar month, skipping settled days, including successful empty days. Events processes both selections in one bounded feed poll. A failed earlier interval must not prevent acquisition of the latest eligible day. An expired feed window records gaps in prior coverage without replacing existing consultation evidence. Accepted events and source outcomes persist atomically per lane. No current-day automatic acquisition or rolling overlap. New verified discoveries whose actual timestamps precede the selected date can be added to their correct historical month without routine re-query of that day.

The owner configures `TIMELINE_HISTORY_ENABLED` (true/false, absent means false) and `TIMELINE_HISTORY_FROM` (inclusive valid date from 2013-11-22 through the latest eligible date). Enabled history requires a date. Once forward work is settled and rate limits permit, consult the newest missing contiguous historical Search slice within one month and between the floor and the day before the anchor. After forward work, enabled history also permits bounded legacy evidence recovery within the date floor. Persist progress separately by hashed legacy identity and group public resource lookups. Attempt matching source records where available, recording actual later public observations with explicit recovery provenance. Terminal unavailable evidence and successful recovery are not retried routinely; transient failure remains retryable. No ordinary settled days are reopened. Disabling history pauses both historical lanes while forward collection continues. The floor applies to public display even with history disabled. Raising it hides earlier dates, lowering or clearing it restores retained records. Invalid settings retain the prior window, allow daily persistence, and block publication until corrected. The owner can dispatch a workflow after changing settings. Explicit targeted synchronization/import remains available independently.

Use REST Search by date interval, with endpoints for issues/PRs and commits and authoritative detail endpoints for enrichment. Include explicit public-repository restrictions even when authenticated. The query templates for the initial month are shown below. Use exact UTC timestamp bounds, with an inclusive last second for Search. Prefilter candidates with reliable action-specific timestamps and verify final normalized timestamps.

```text
is:public is:pr author:renanfranca created:2026-11-01T03:00:00Z..2026-12-01T02:59:59Z
is:public is:pr is:merged author:renanfranca merged:2026-11-01T03:00:00Z..2026-12-01T02:59:59Z
is:public is:issue author:renanfranca created:2026-11-01T03:00:00Z..2026-12-01T02:59:59Z
is:public author:renanfranca author-date:2026-11-01T03:00:00Z..2026-12-01T02:59:59Z
```

Use `/search/commits` for the last query. Verify commit authorship against the returned account identity. Search-based commit coverage is limited to default branches. Do not infer all-branch coverage, review/comment completeness, or complete transition history from Search. Search results may be inaccessible or incomplete even for successfully paginated queries. Paginate up to the available result set, recursively subdivide date windows that exceed the 1,000-result cap, and retry or subdivide incomplete responses where supported. If a minimum feasible window remains saturated or incomplete, record that gap and preserve the valid results. Report source limits and indexing or access gaps separately from successful coverage.

Both recent and interval synchronization must complement actor-based collection with the PR author/merge search so that a maintainer's acceptance of Renan's PR is recorded. Enrich eligible unknown or unresolved logical actions with the needed details. A search query identifies candidate objects. An actual action-specific timestamp and attribution determine which new events enter the monthly dataset.

### 5.2 Historical GH Archive import

GH Archive is the historical source for actor-driven events and recovery of suspected incremental gaps. Its hourly public archives start in 2011. Its older records use the previous Timeline API, so validate and support the actual relevant historical schema before declaring those years imported. Use the BigQuery public dataset for monthly collection. Hourly files may be used for targeted investigation of discrepancies. Bulk downloading worldwide activity for entire months is excluded from the initial approach.

The initial implementation generates SQL for a requested local calendar month and imports the maintainer's exported JSON or newline-delimited JSON (NDJSON). The generated query must select the full available source export row and payload, constrain the UTC time interval including necessary adjacent UTC partitions, and prefer `actor.id = 6011616` with verified identity handling for older formats. The real BigQuery table and payload schema must be confirmed before use. Actor-based retrieval must be complemented by REST Search for accepted PRs, since their merging actors may be other people.

For each declared complete import, validate sample source evidence and discrepancies, verify boundary coverage, and reconcile duplicates with REST inputs. A full processed import with inherent limitations establishes settlement while retaining partial coverage; later sample-only or failed imports preserve that evidence. Extend historical coverage in manageable monthly batches toward the account creation date. Backfill remains explicitly partial for unsupported, missing, or unverified historical records.

Document a manual BigQuery Sandbox workflow and the free quota limitations. Before a large query, validate its schema and perform a dry run or equivalent query cost estimate. Set a maximum bytes billed limit when the execution environment supports it and check the actual available free quota. Explicit maintainer authorization is required for a large backfill or a query that can create charges. Do not enable billing or create paid resources. Automated GH Archive enrichment requires proof of a trustworthy, bounded, genuinely free source with reliable official identity and complete partition coverage. The bounded hourly pilot did not establish matching known events or historic partition semantics; no authorized no-billing BigQuery project/credentials were available. Automatic Search remains available and the manual archive path is retained. A missing archive import does not block publication.

Bulk exported archive files are local acquisition inputs. Validate their schema and retain only complete relevant public records in the versioned acervo. Document BigQuery rows as source export representations with actual import observation time. Record the actual archive coverage associated with each import so truncated or sample-only exports cannot be presented as full-month consultation.

### 5.3 Maintainer command contract

Provide npm scripts with the following interfaces.

```bash
npm run timeline:query -- --month 2026-11
npm run timeline:import -- --file ./imports/2026-11.ndjson --source gharchive
npm run timeline:import -- --file ./imports/2026-11.ndjson --source gharchive --month 2026-11
npm run timeline:sync -- --from 2026-11-01 --to 2026-11-30
npm run timeline:sync -- --recent
npm run timeline:remove -- --id '<logical-event-id>'
npm run --silent timeline:export -- --date 2026-11-30
npm run --silent timeline:export -- --month 2026-11
npm run --silent timeline:export -- --from 2026-11-01 --to 2026-12-19
npm run timeline:rebuild
```

- `timeline:query` validates the local month and generates the corresponding archive SQL for manual execution. It does not execute a cloud query.
- `timeline:import` accepts JSON and NDJSON archive exports, validates records, enriches public resources where necessary, and reconciles affected months and the manifest. The optional `--month YYYY-MM` declares the export's consulted local calendar month. Supply it only with a complete export from the corresponding successful monthly query, including an empty complete export. Validate that the records belong to that month, record the declared coverage and any validation gaps, and retain actual query and export evidence for import verification. Without `--month`, merge eligible records into their respective months and record only partial archive coverage.
- `timeline:sync --from ... --to ...` validates an inclusive local date range, acquires the applicable REST Search results, and reconciles available recent Events data. It updates affected months while preserving existing history.
- `timeline:sync --recent` acquires new public Events and complementary incremental REST Search results, including author-based merged PRs, using the persisted day ranges, morning eligibility, and independent optional history settings in Section 5.1. Known accepted events are reused locally and are not routinely enriched again. It records any suspected missed interval.
- `timeline:export` selects a local civil day, month or inclusive interval offline and returns deduplicated original records, capture provenance, eligible normalized facts and legacy status. Include relevant unprojected evidence and filter all explicit removals; omit full shared or ambiguous records when they would surface a removed action. Date selection is independent of the public display floor.
- `timeline:rebuild` validates original evidence, reconciles recorded projections and retained legacy or corrected facts, applies exclusions and generates the public view deterministically offline.
- `timeline:remove --id ...` is the maintainer's explicit local operation to remove one stored logical event from the active history. Identify the event by its stable logical ID, update the affected month and manifest atomically, and retain a durable exclusion for its canonical event identity and known source identities so subsequent synchronization or reimport cannot silently restore it. Exclusion records must contain only the minimal identifiers needed for recognition, preferably digests of those identities, and must not be published as activity data. An already removed identity is a successful no-change operation. An unknown identity must produce an actionable diagnostic. Only the explicitly selected normalized event is removed. Retain its original JSON in Git and suppress its evidence in supported analysis, including shared source records when necessary. Acquisition coverage remains evidence of the previous source consultation. The command does not contact GitHub or rewrite Git history, and a corrected validated snapshot can be published through the authorized publication workflow.

Invalid arguments, invalid input, authentication or permission failure, interrupted acquisition, and deferred rate-limited work must have actionable diagnostics. Return a successful exit status for a genuinely successful operation, including no material change. Recent sync returns 0 for successful/no-change work, 2 for incomplete acquisition with a coherent snapshot, 3 for invalid history settings with daily progress retained, and 1 for fatal errors. Collection failures must be visible to automation and must never be presented as a completed synchronization. Distinguish recoverable source gaps and permanently unsupported coverage. Diagnostics must not include tokens, raw private content, author emails, or unnecessary source responses.

## 6. Privacy, licensing, and project constraints

### 6.1 Public source evidence and historical retention

- Public scope is established by the public Events endpoint, explicitly public-filtered Search, or the public GH Archive source. The captured public record is evidence of historical eligibility. A successful authenticated arbitrary detail response alone is insufficient; complementary resource or comparison data must have independent public scope such as a successful anonymous request.
- Preserve relevant original public source records even when current repository or resource access is unavailable. Use source-backed identity, action timestamp, title and link where present, and a factual label or repository link when optional details are unavailable. Keep unresolved relevant evidence with its attribution or coverage gap. Do not manufacture identity or action facts.
- Accepted historical events remain persisted when the source resource is renamed, edited, deleted or made private. Routine acquisition must reuse accepted facts and avoid current visibility revalidation. Source captures remain immutable distinct observed versions. Later recovery of legacy evidence records the actual capture time and never claims a later observation was the lost historical payload.
- Maintainer removal updates the active timeline and supported analysis atomically, with durable exclusion hashes preventing automatic restoration. Original JSON remains in Git. Shared original evidence must be omitted or safely filtered in analysis when it supports an excluded action. Prior Git commits, artifacts, external copies and caches may retain the removed activity.
- Keep collector credentials, HTTP authentication headers and private authenticated detail responses out of the acervo and all published artifacts. Store complete relevant public source fields, including public titles, comment bodies and author email fields when present. The public browser dataset contains normalized facts only. Do not use editorial content patterns to reject otherwise eligible public subjects. Keep the original code/documentation license separate from third-party content rights.
- Validate external schemas, string and input sizes, identifiers, and URLs. Render external titles and labels as escaped text using Vue. Treat content from issues, commits, and archives as untrusted data. Do not execute it as instructions or render arbitrary external HTML. Link only to validated public GitHub resources.
- Production data must consist of acquired real events. Test fixtures and illustrative examples belong in test resources and must not be included in the production site or public dataset.

### 6.2 Open-source license

The project MUST use Apache License 2.0. During project initialization, add the official English license text to the root `LICENSE` file, declare `"license": "Apache-2.0"` in `package.json`, and identify the license in `README.md`. GitHub's repository license detection should identify Apache-2.0 once the license is published. The license covers the project's original code and documentation. Preserve relevant dependency licenses and third-party attribution and NOTICE requirements in source and distributions where applicable. Respect the rights and applicable terms of third-party material obtained from GitHub and GH Archive, including original resource titles and metadata. The project's license does not grant additional rights over third-party content.

## 7. Implementation boundaries and operation

Use VitePress stable (1.6.4 was verified as the npm stable release during specification preparation), Vue 3, TypeScript strict mode, Node.js 24 LTS, and npm with a committed lockfile. VitePress 1.6.4 uses Vite 5. Select compatible versions of Vitest, Vue Test Utils, Vue tooling, and Playwright, and verify them with a clean install, typecheck, tests, and build. Avoid unnecessary framework replacements or mandatory paid dependencies. Keep app-specific Vue components integrated into the default theme, using targeted theme extensions as needed.

Configure the VitePress production base as `/github-timeline/`. Resolve asset and data URLs relative to that base. Both language routes must be pre-rendered and directly accessible on GitHub Pages without server-side route rewriting. Deploy the actual VitePress build output, such as `docs/.vitepress/dist` when `docs` is the source root.

Use GitHub Actions for unprivileged CI and authorized synchronization/deployment.

- CI for pull requests and ordinary source changes must provide runnable lint, typecheck, behavior tests, and a production build. Untrusted pull requests must never perform privileged collection, access collection credentials, commit public data, or deploy.
- Run daily synchronization at 08:17 America/Sao_Paulo using the local-time cron schedule, with a manual `workflow_dispatch` mechanism and a main push trigger. Preserve daily acquisition progress independently of optional history and publication, without revalidating historical data. Document the cutoff, source settlement, GitHub schedule delays, and possible disabling after 60 days of inactivity in a public repository.
- Start with the workflow `GITHUB_TOKEN`. Verify that it can use the required public REST endpoints and obtain the expected rate limits. If insufficient, document the required minimum credential access and obtain explicit configuration authorization before expanding permissions. Token material must stay in the collector environment.
- Serialize publication and data updates. Commit verified normalized JSON, original source objects, source indexes, manifest, durable acquisition/recovery progress, and manual exclusions on the authorized branch only when data, acquisition progress, coverage, or exclusions materially change. Avoid overwriting concurrent history. Keep verified snapshots coherent and follow any branch protection in force. If direct bot commits to `main` become unavailable, preserve the protection and use an authorized data branch or reviewed change mechanism before publishing the corresponding approved snapshot.
- Synchronization, validated snapshot persistence, build, and deployment of the resulting version must be connected within the same authorized workflow. A push using the workflow `GITHUB_TOKEN` does not trigger a new Pages build. Preserve and commit a coherent locally validated snapshot containing partial successful acquisition results, even when the collector reports a failed source. Report the failure truthfully. Never publish an invalid snapshot or describe incomplete acquisition as fully successful. Any coherent snapshot with valid settings is eligible for publication. Invalid settings, invalid data or failed Git persistence block deployment; history acquisition or legacy evidence recovery failure does not. Record the exact persisted commit, built public manifest SHA-256, Pages URL, Actions run ID and deployment time in the same run summary. A manual historical removal must be eligible for a corrected deployment regardless of unrelated acquisition gaps.
- Configure Pages to use GitHub Actions, use verified compatible releases of the official configure-pages, upload-pages-artifact, and deploy-pages actions, and grant only the permissions required in each job, including Pages and identity-token access for deployment. Keep privileged jobs isolated from untrusted PR execution.

Maintain concise documentation for installation and local development, tests and build, data model and sources, query generation and cost estimation, manual archive export/import, incremental synchronization and durable settled day ranges, optional credential setup, Pages publication, recovery from missed runs and source gaps, explicit manual removal and exclusions, and the known limitations of historically retained public data and coverage. Future development should follow behavior-oriented TDD and the maintainer's lowercase Conventional Commits preference.

## 8. Behavioral acceptance and evidence

The development work must demonstrate the following scenarios with behavior-oriented tests and appropriate real-source and deployed-site checks. Use Vitest for the domain and acquisition/persistence behavior, Vue Test Utils for component interaction where appropriate, and Playwright for browser behavior and production-base deployment checks. Deliberate test fixtures may simulate errors and rare transitions. The first release uses existing verified real activity in addition to deterministic tests; production deployment is verified separately.

| ID | Scenario | Required observable result |
| --- | --- | --- |
| A01 | Open the deployed root and Portuguese route directly on desktop and mobile. | Public access without authentication, correct locale, compact timeline, native theme switching, keyboard-operable controls, and working public links. |
| A02 | Select a day, month, year, or inclusive interval, then choose type, repository, and title filters. | Correct visible rows in descending chronological order, mixed repositories and activity types within each day, default stars/forks hidden and explicitly selectable. Query string matches the selection. |
| A03 | Copy a filtered link, reopen it, refresh, switch language, and navigate Back/Forward. | Period and applicable filters are restored. Both languages use the same event data. Invalid period parameters show a localized recovery message. |
| A04 | Request a long interval, change filters while files load, and simulate a failed monthly fetch. | Only relevant months are loaded progressively. Visible coverage/loading status is truthful, stale responses cannot replace newer selections, and retry can restore missing results. |
| A05 | Ingest two copies of the same official event and overlapping Search and archive records for a PR. Reencounter an accepted event in a later run. | One logical row per action, both opening and merge retained, provenance merged, and unrelated or repeated reopen/close events preserved. An already accepted identity uses the stored details without another network detail request. A new merge of a previously known PR requires source evidence of that action. Complete identical raw objects are deduplicated and distinct observations retained. |
| A06 | Ingest a PR authored by Renan and accepted by another maintainer, then one merged by Renan. | Accurate actor, relationship, real action timestamps, and distinct labels. A merge is never counted twice or mistaken for an unmerged close. |
| A07 | Ingest pushes without commit lists, multiple pushes carrying a repeated SHA, and commits with verified authorship. | Distinct push rows and one commit per repository/SHA, factually accurate titles and links, and no fabricated commit count, authorship, or message. Malformed comparison candidates are isolated and eligible following commits are retained. |
| A08 | Ingest times immediately before and after UTC/local day and month boundaries, including historical daylight saving transitions. | Correct UTC persistence, local calendar grouping, month placement, inclusive period filtering, and stable tie ordering. Source retrieval includes required boundary records. |
| A09 | Migrate the existing dataset, repeat import/sync, lose the optional cache, interrupt a write, and attempt competing updates. After a source failure, restart from the persisted repository state. | Migration preserves existing logical event identities, month counts, and acquisition coverage while removing legacy visibility-only coverage. Valid previous data and newly verified partial results retained, no duplicate rows, stable normalized output, coherent monthly files and manifest, durable source day ranges and successful retry without losing history. Reimporting a partial sample does not erase previously established successful consultation evidence. Original objects and source indexes commit atomically, validate against their digests and preserve the exact 627 legacy rows, with missing original evidence explicit. |
| A10 | Simulate pagination, Events saturation, REST rate limits, Search results exceeding 1,000, incomplete results, interrupted acquisition, and two consecutive recent synchronizations with settled source days, paused/resumed history and invalid settings. | Date window splitting and bounded retries where feasible, correct polling and rate deadlines, recoverable progress, preserved valid data, and recorded unresolved coverage gaps. The next routine synchronization skips settled days per source and retries only missing days. Historical Search resumes at the newest missing slice when enabled. Legacy evidence recovery is separately bounded, persisted, respects the floor and does not reopen settled days. It reuses previously accepted event records without making detail requests, acquires new events, and handles an unavailable Events interval as a reported gap. |
| A11 | Browse an unimported month, a successfully consulted month without events, a partial period, and a fully loaded selection with no filter matches, a hidden date, and a day beyond the eligible window. | Each state is distinguishable in both locales. Available data remains visible and the coverage claim is limited to the actual consulted sources. |
| A12 | Import a public historical occurrence with a now inaccessible resource, a genuinely non-public candidate, and an optional detail failure. Explicitly remove a selected activity and replay/import/rebuild/export. | Source-proven public records and their complete fields are retained, private authenticated content is excluded, valid rows have source facts or factual fallback, and optional failure allows settlement. Removal excludes the selected row and associated evidence from supported analysis while retaining raw objects in Git. Shared evidence is omitted where necessary. Browser assets contain only normalized data and never collector credentials or raw payloads. |
| A13 | Evaluate free automated archive sources with bounded evidence, and exercise manual full/sample import. | Source feasibility and limitations are documented. A qualifying adapter requires verified identity, partition completeness and finite cost/transfer limits; otherwise automated Search and manual archive import remain usable. Full archive evidence and complete relevant source export rows survive samples and failures. No archive data is required for first publication. |
| A14 | Run a clean dependency installation, lint, typecheck, automated tests, and production build. | All checks pass with compatible locked dependencies. Base-relative assets and monthly data are accessible, no full-history bundle or fixtures are published, and the browser requires no authenticated data API. |
| A15 | Run scheduled or manual synchronization in the authorized workflow, including when archive coverage is unavailable or one source fails after another returns new valid data. | Valid normalized data, source objects, source indexes and durable acquisition/recovery progress commit together only for material changes. A coherent partial acquisition is persisted with explicit failure evidence. A coherent snapshot is eligible even when archive data or restored legacy originals are missing. Invalid requested settings or failed Git persistence prevent deployment. The exact committed projection is validated, built and deployed in the same workflow, with run metadata recorded. A later manual removal can be published even when unrelated acquisition fails. Recovery from failures or missed schedules is documented and practicable. |
| A16 | Inspect repository and distribution licensing. | Root license contains the official Apache License 2.0 text, npm and README identify Apache-2.0, GitHub detects the license, and applicable third-party license notices are retained. |

### Real acceptance case already identified

The public [Énóis Design System PR #468](https://github.com/Rede-ENois/enois-design-system/pull/468) was checked against GitHub's REST PR detail endpoint during specification research.

| Field | Verified value |
| --- | --- |
| Author | `renanfranca` |
| Opened | `2026-11-30T12:09:08Z` (09:09:08 local) |
| Merged | `2026-11-30T12:28:52Z` (09:28:52 local) |
| Merged by | `melmonfre` |
| Repository visibility | Public |

History for November 30 must contain one PR opening row and one later acceptance row for this PR if accepted during initial public verification. They must link to the PR, reflect the actual times and actor relationships, and remain two logical events when collected from multiple sources. At first-release acceptance, compare the real example with the public GitHub resource and record the outcome as evidence. Such an explicit acceptance check does not create a recurring historical revalidation requirement. This individual read-only probe is evidence of the source capability for this case. Real archive reconciliation and production deployment remain pending.

## 9. External prerequisites and reference evidence

The following prerequisites must be resolved during development before claiming the initial release is complete.

- Before optional manual or automated archive enrichment, verify actual schemas and query boundaries, estimate scan bytes and free quota, and obtain any required authorization. BigQuery credentials and real complete export remain external to first publication.
- Verify REST scopes and rate behavior with the intended workflow `GITHUB_TOKEN`. The read-only probes used the existing local GitHub CLI authentication. They do not establish workflow credential capability.
- Verify the current stable dependency and GitHub Actions compatibility through installation and actual CI. Configure Pages under authorized repository access and verify the deployed base and both locale paths from a real visitor session.
- Validate source discrepancies, acquisition coverage, public source-time proof, original evidence, manual exclusion and offline analysis behavior, and the acceptance scenarios above. Record incomplete acquisition in coverage and any unverified rollout scenario in the ExecPlan or the actual workflow run. Do not claim comprehensive GitHub history or continuous verification of past resource visibility.

Technical premises were checked against the following official or primary documentation during specification preparation.

- VitePress [build-time data loading](https://vitepress.dev/guide/data-loading), [Vue in Markdown](https://vitepress.dev/guide/using-vue.html), [default theme layouts](https://vitepress.dev/reference/default-theme-layout), [SSR compatibility](https://vitepress.dev/guide/ssr-compat), [internationalization](https://vitepress.dev/guide/i18n), and [deployment](https://vitepress.dev/guide/deploy).
- GitHub [REST Events](https://docs.github.com/en/rest/activity/events), [event types](https://docs.github.com/en/rest/using-the-rest-api/github-event-types), [REST Search](https://docs.github.com/en/rest/search/search), [commit search](https://docs.github.com/en/search-github/searching-on-github/searching-commits), [issue and PR search](https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests), and [REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).
- [GH Archive dataset documentation](https://www.gharchive.org/), [BigQuery Sandbox](https://docs.cloud.google.com/bigquery/docs/sandbox), and [BigQuery cost estimation and maximum bytes billed](https://docs.cloud.google.com/bigquery/docs/best-practices-costs).
- GitHub [custom Pages workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages), [`GITHUB_TOKEN` behavior](https://docs.github.com/en/actions/concepts/security/github_token), and [scheduled workflow disabling](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows).
- [Node.js release status](https://nodejs.org/en/about/previous-releases) and [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0), with [GitHub repository licensing guidance](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository).
