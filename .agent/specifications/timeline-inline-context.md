# Inline Context in the Timeline

**Status:** Requirements approved by the maintainer on 2026-12-22. Implemented on 2026-12-22 (ExecPlan `.agent/execplans/timeline-inline-context.md`). The real backfill has not been run yet.

**Source:** The maintainer's request to read more context without leaving the timeline (PR descriptions, review comments, and a tappable repository with its description), the interactive prototypes reviewed on 2026-12-22, and the maintainer's decisions recorded in this document. The prototypes illustrate the decisions; this document governs.

**Relationship to the main specification:** This document extends [Personal GitHub Activity Timeline](personal-github-timeline.md). It amends that specification only where Section 9 says so. Every other requirement of the main specification remains in force, including identity, reconciliation, coverage, filters, progressive loading, localization, accessibility, and publication safety.

## 1. Purpose and observable success

Today each row shows an action, a time, a repository name, and a title that links to GitHub. To understand what a PR changed, what a comment said, or what a repository is, the visitor must leave the timeline. This feature brings that context into the row and the repository name.

Success means a visitor can:

- open the description of a PR or issue, the text of a comment or review, the full message of a commit, or the notes of a release directly below its row, then continue scrolling from the same place;
- select a repository name and read what the repository is, its primary language, topics, and star count, then jump to GitHub or narrow the timeline to that repository; and
- do both with a keyboard, a screen reader, or a touch screen, in English and Brazilian Portuguese, on desktop and Android-sized mobile screens.

## 2. Scope

### 2.1 In scope

- An inline details disclosure on eligible rows (Section 3).
- A repository card opened from the repository name on every row (Section 4).
- Safe rendering of Markdown detail text (Section 5).
- Capture of detail text and repository metadata during ongoing collection, and a manual, resumable command that captures them for already accepted events (Section 6).
- Public detail and repository files that the browser loads on demand (Section 7).

### 2.2 Out of scope

- Searching detail text. Search MUST continue to match only the stored title or displayed subject, exactly as in the main specification.
- Content written by anyone other than the subject (`renanfranca`, ID `6011616`), including comments by other people on the subject's PRs.
- Refreshing detail text that has already been captured (Section 6.3).
- Loading images or other embedded media from detail text.
- The absence of `review` events in the current dataset. It is a possible collection defect and belongs in a separate issue.

### 2.3 Unchanged behavior

The row's action label, time, repository name text, title, and title link remain as they are. Filters, URLs, progressive loading, coverage states, and the monthly event files keep their current meaning. A visitor who never opens a disclosure or card sees the same timeline as before, apart from the added controls.

## 3. Inline details

### 3.1 Content by row

A row has details when the published data holds detail text for it under the following rules. The detail text MUST have been written by the subject; Section 6.1 defines how authorship is established.

| Row type                                             | Detail text                                                                                     |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `pr_opened`, `pr_merged`, `pr_closed`, `pr_reopened` | The PR description, only when the subject authored the PR                                       |
| `issue_opened`, `issue_closed`, `issue_reopened`     | The issue description, only when the subject authored the issue                                 |
| `issue_comment`                                      | The subject's comment body                                                                      |
| `review_comment`                                     | The subject's comment body, plus the commented file path and line when the source provides them |
| `review`                                             | The subject's review body, when the review has one                                              |
| `commit`                                             | The full commit message                                                                         |
| `release`                                            | The release notes, only when the subject authored the release                                   |
| `push`, `ref_created`, `ref_deleted`, `star`, `fork` | None                                                                                            |

A `pr_merged` row whose actor is the subject but whose PR was authored by someone else MUST NOT show the PR description. The authorship rule applies to each row, not to each row type. An empty or whitespace-only body produces no details.

### 3.2 Disclosure behavior

- A row with details MUST show a Details / Detalhes button next to its title link. A row without details MUST NOT show the button, and the browser MUST be able to tell whether a row has details without downloading any detail text.
- Activating the button expands the detail region directly below the row, inside the row's list item. Activating it again collapses the region. The button MUST expose `aria-expanded` and an accessible name that identifies the row.
- Any number of rows MAY be expanded at once. Expanding or collapsing a row MUST NOT move keyboard focus away from the button, MUST NOT scroll the page, and MUST NOT change the URL.
- Expanded state is not part of the shareable selection. Changing filters, submitting a search, or reloading the page MAY collapse all rows. Progressive loading of older batches MUST NOT collapse rows that are already open.
- The detail region shows, in this order: a label naming the kind of content (for example "PR description" / "Descrição do PR", or for a review comment the file path and line); the rendered text (Section 5); a localized capture line, "Captured on {date}" / "Capturado em {date}", with the civil date in America/Sao_Paulo; and a link to the original resource on GitHub.
- While the detail file for the row's month is loading, the region MUST show a localized loading state that is announced to screen readers. If loading fails, the region MUST show a localized error and a Retry / Tentar novamente button. A failure MUST NOT affect the rest of the timeline or other rows.

### 3.3 Detail text that is no longer available

Detail text is captured evidence. Once accepted, it remains available even if the original resource later becomes private, is deleted, or is edited. A row whose detail text was never captured shows no Details button. It MUST NOT show placeholder or fabricated text.

## 4. Repository card

### 4.1 Behavior

- The repository name on every row MUST become a button that keeps the current visible text. Its accessible name MUST identify the repository and say that it opens repository information.
- Activating it opens a card directly below the row's metadata line. Activating it again, or pressing Escape while focus is inside the card, closes the card and returns focus to the button. The button exposes `aria-expanded`.
- Opening a card MUST NOT move focus out of the row, scroll the page, change the URL, or close other open cards or details.

### 4.2 Content

When published metadata exists for the repository, the card shows:

- the full repository name;
- the description, as plain text, or a localized "No description" / "Sem descrição" when the repository has none;
- the primary language, when GitHub reports one;
- the topics, when present, as plain text labels;
- the star count, formatted for the locale;
- a localized line with the civil date on which this metadata was collected, "Repository information from {date}" / "Informações do repositório de {date}";
- an "Open on GitHub" / "Abrir no GitHub" link to the validated repository URL; and
- a "Show only this repository" / "Ver só este repositório" link that applies the existing repository filter (`?repo=<owner/name>`) while preserving the other active filters, using the same rules as the main specification for filter changes.

When no metadata exists for the repository, or the latest collection attempt established that the repository is unavailable, the card MUST show the repository name, a localized "Repository information unavailable" / "Informações do repositório indisponíveis", and the filter link. It MUST NOT show a GitHub link to a repository known to be unavailable.

The repository card applies to every row, including rows without details. For `fork` rows the card describes the row's `repository`; the fork target remains reachable through the row's title link.

## 5. Safe rendering of detail text

- Detail text MUST be rendered as GitHub-flavored Markdown restricted to: paragraphs, line breaks, headings, emphasis, strikethrough, block quotes, ordered, unordered, and task lists (checkboxes are read-only), inline code, fenced code blocks, tables, horizontal rules, and links.
- Raw HTML in the source, including tags, comments, and entities that would produce markup, MUST NOT reach the DOM as markup. It is dropped or shown as literal text; it MUST NOT be executed or interpreted.
- Images MUST NOT be loaded. Each image becomes a text link labelled with its alternative text, or with a localized "Image" / "Imagem" when it has none, subject to the link rules below.
- Links MUST use the `https` scheme and a valid host, with no credentials. They are rendered with `rel="nofollow ugc noopener noreferrer"`. Any other scheme, including `http`, `javascript`, `data`, and relative or malformed URLs, MUST be rendered as plain text. Autolinked GitHub references such as `#123` or `@user` are not expanded.
- Commit messages and release notes use the same renderer. A commit message whose body is plain text still renders correctly because it is valid Markdown.
- Detail text longer than 20,000 characters MUST be cut at or before that limit without splitting a code point, followed by a localized "Continue reading on GitHub" / "Continuar lendo no GitHub" link to the original resource. The stored source evidence keeps the full text.
- Rendering MUST NOT widen the page on a 360 px screen. Code blocks and tables scroll horizontally inside the detail region.
- Detail text is untrusted data, as all external content is in the main specification. It is never treated as instructions or executable code.

## 6. Capture and collection

### 6.1 What is captured and from where

Capture MUST store the complete relevant public source JSON in the versioned acervo, following the main specification's rules for originals, provenance, deduplication, and capture time, including its single exception: the `patch` field of each entry in a top-level `files` array is not stored. The normalized detail projected for publication contains only what Sections 3 and 4 display.

- PR and issue descriptions come from the public PR or issue detail. They are published only when the detail's author ID is `6011616`.
- Comment and review bodies come from the event payload when it includes them, otherwise from the public comment or review detail. They are published only when the comment's or review's author ID is `6011616`. Review comment file path and line come from the same record.
- Full commit messages come from the commit record already used to establish authorship, or from the public commit detail.
- Release notes come from the release record. They are published only when the release author ID is `6011616`.
- Repository metadata (description, primary language, topics, star count, availability) comes from the public repository detail, keyed by the verified repository identity, including its numeric ID when known. A rename keeps one metadata record for the same numeric ID.

Credentials, authentication headers, and private responses remain excluded, exactly as in the main specification.

### 6.2 Ongoing collection

- When synchronization accepts a new event of a row type that can have details (Section 3.1), it MUST capture the detail text for that event, reusing records it already holds before requesting public detail.
- At the end of each daily synchronization, repository metadata MUST be refreshed for every repository that has at least one accepted event on the synchronized days. A synchronized day is one that an acquisition lane settled in that run; a day whose consultation failed does not trigger a refresh.
- A detail or metadata request that fails because of rate limiting or a transient error MUST NOT block publication of the events themselves. The missing capture is recorded as pending and retried by later synchronizations and by the command in Section 6.4. A request that establishes the resource is unavailable records that outcome and is not retried by ordinary synchronization.

### 6.3 Frozen activity text, current repository metadata

- Captured detail text for an event MUST NOT be replaced by later collection. Its capture date is the actual capture time of the source record used. If several source records for the same event carry different text, the earliest captured record that satisfies Section 6.1 provides the published text. A record whose body is empty or whitespace-only provides no text, so a later record with non-empty subject text may still be published when no earlier text exists.
- Repository metadata is replaced by each successful refresh, and the card shows the date of the refresh that produced it. A refresh that fails leaves the previous metadata in place. A refresh that establishes unavailability switches the card to the unavailable form.
- Stars and topics of repositories without recent activity can therefore be stale; the visible collection date makes this explicit.

### 6.4 Backfill command

A manual maintainer command MUST capture missing detail text and repository metadata for events already accepted in the dataset.

- It is run locally with a GitHub token supplied through the environment, as the existing collection commands are, through `npm run timeline:context -- [--from YYYY-MM-DD --to YYYY-MM-DD]`. It is not run by the daily workflow.
- Request policy (maintainer decision of 2026-12-22): each repository is first requested anonymously; that response is itself the repository metadata capture and establishes public scope. Event detail is then requested with the configured token only inside a repository confirmed public in the same run. A record flagged private is rejected and never stored. Without a token the same procedure runs anonymously. Synchronization uses the same procedure.
- It processes only accepted events that can have details and lack captured detail, plus repositories that lack metadata. It MAY accept an optional civil date interval to limit its work.
- It is idempotent: running it again after completion makes no requests for already captured items and produces identical dataset bytes. It is resumable: after an interruption, including a rate limit, a later run continues and the final result equals an uninterrupted run.
- It respects GitHub rate limits through the existing client behavior and stops cleanly when the limit cannot be waited out, reporting how many items remain.
- A resource confirmed private, deleted, or otherwise unavailable is recorded as a gap and never filled with fabricated text. A resource whose author is not the subject yields no published detail.
- It MUST NOT change any event's identity, timestamp, subject, link, type, month, or provenance, and MUST NOT add or remove events.
- It ends with a summary: items captured, items unavailable, items without subject authorship, and items still pending, followed by the repository counts (refreshed, unavailable, pending). It exits with 0 when nothing remains pending, 2 when items remain because of rate limits or transient failures, and 1 on fatal errors.

For the dataset as of 2026-12-22 (686 events across 26 repositories, 91 PRs, 17 issues, 31 comments, and 329 commits), a complete run requires on the order of 500 requests, within one hour of an authenticated token's quota.

### 6.5 Removal

`timeline:remove` MUST also remove the removed event's detail from the public view and from supported analysis output. Original source records remain in the acervo, as for every removal today. Repository metadata is removed from the public view when no published event references the repository any more.

## 7. Public data

- Monthly event files keep their current fields. Each event that has published details MUST carry an indicator that it has details, so the browser can decide whether to show the Details button without loading detail text.
- Detail text MUST be published in separate per-month detail files, one per month that has at least one event with details, keyed by logical event ID. The browser MUST request a month's detail file only when a row of that month is first expanded, and MUST request it at most once per page session while it succeeds; overlapping expansions of rows in the same month share one request.
- Repository metadata MUST be published in a single repository file covering every repository referenced by published events. The browser requests it only when the first repository card is opened, at most once per page session while it succeeds.
- The manifest MUST reference every detail file and the repository file with their content digests, and the existing validation MUST reject missing, altered, and extra files. The public window projection (Section 4.1 of the main specification) MUST also apply to detail files, omitting months outside the window.
- The public data version MUST increase. The browser MUST validate the new version and show the unsupported-version diagnostic ("This page does not support the published data version. Reload the page later." / "Esta página não suporta a versão dos dados publicados. Recarregue a página mais tarde.") for any version it does not support. A build MUST be able to regenerate all public files offline from the acervo with `timeline:rebuild`.
- Published detail and repository files MUST contain only what Sections 3 and 4 display, never the full source JSON.
- Implemented file names and shapes (public version 2):
  - `data/manifest.json`: `version: 2`; each month entry MAY carry `details: { filename, digest, count }`; top-level `repositories: { filename: "repositories.json", digest }`, or `null` when no event is projected.
  - `data/YYYY/YYYY-MM.json`: `version: 2`; canonical events, plus `details: true` on events with published detail.
  - `data/details/YYYY/YYYY-MM.json`: `{ version: 2, month, details: [{ id, kind, text, truncated?, capturedAt, path?, line? }] }`, sorted by event ID; `kind` is `pr`, `issue`, `issue_comment`, `review_comment`, `review`, `commit` or `release`. The original link is the event's validated `url`.
  - `data/repositories.json`: `{ version: 2, repositories: [...] }`. An available entry has `id?`, `names`, `fullName`, `description`, `language`, `topics`, `stars`, `collectedAt` and `url`; a repository without metadata, or established unavailable after its latest capture, has `{ id?, names, unavailable: true }`. The browser resolves a row by `repository.id`, otherwise by lowercased name among `names`.

## 8. Localization and accessibility

All new labels, states, dates, numbers, and accessible names exist in both locales with the same features. New controls have 44 px touch targets, visible focus, and theme-native contrast in light and dark appearance. Loading, error, and retry states are announced politely to screen readers. Nothing conveys state by color alone.

## 9. Amendments to the main specification

This document changes the following statements of [personal-github-timeline.md](personal-github-timeline.md). Implementation MUST update that document accordingly.

| Main specification | Statement                                                                                                                                | Amendment                                                                                                                                                                                                                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Section 4.2        | "Ordinary synchronization and repeated imports MUST NOT re-enrich accepted historical events merely because they are encountered again." | Still holds for events, identity, and facts. Exceptions: the backfill command (Section 6.4) may capture missing detail text and repository metadata for accepted events, and synchronization retries pending captures and refreshes repository metadata (Section 6.2). Neither may change accepted event facts. |
| Section 6.1        | "The public browser dataset contains normalized facts only."                                                                             | The public dataset also contains the subject's detail text and repository metadata defined in Sections 3, 4, and 7 of this document, never full source JSON.                                                                                                                                                    |
| Section 6.1        | "Link only to validated public GitHub resources."                                                                                        | Still holds for links the timeline itself creates. Links inside rendered detail text follow Section 5: any valid `https` URL, marked as user-generated content.                                                                                                                                                 |

## 10. Acceptance scenarios

| ID  | Scenario                                                                                                                                              | Expected result                                                                                                                                                                                             |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C01 | Open two rows' details in different months with the keyboard, then collapse one, in both locales and on a mobile viewport.                            | Each region opens below its row, focus stays on its button, the page does not scroll, the URL does not change, and each month's detail file is requested once.                                              |
| C02 | Expand a row while the next batch loads automatically.                                                                                                | Already open rows stay open, reading position and focus are preserved, and no duplicate requests occur.                                                                                                     |
| C03 | Fail the detail file request, then retry.                                                                                                             | The row shows a localized, announced error and Retry; the rest of the timeline keeps working; Retry loads the details.                                                                                      |
| C04 | Render a row with no captured detail, and a `push` row.                                                                                               | Neither shows a Details button.                                                                                                                                                                             |
| C05 | Render a `pr_merged` row whose PR was authored by another person and merged by the subject.                                                           | No Details button; the repository card still works.                                                                                                                                                         |
| C06 | Render detail text containing raw HTML, a script tag, an image, an `https` link, a `javascript:` link, an `http` link, a table, and a long code line. | No markup or script from the text runs; the image becomes a text link; only the `https` link is a link, with the required `rel`; the table and code scroll inside the region; nothing widens a 360 px page. |
| C07 | Render detail text of 25,000 characters, including multibyte characters near the limit.                                                               | The text is cut at or before 20,000 characters without a broken character, followed by the Continue reading link.                                                                                           |
| C08 | Render a review comment with path and line.                                                                                                           | The region label shows the file path and line; the link opens the comment anchor.                                                                                                                           |
| C09 | Open repository cards for a repository with full metadata, one without description, one without metadata, and one known to be unavailable.            | Each shows the content of Section 4.2 for its case, with collection date when applicable; Escape closes the card and returns focus.                                                                         |
| C10 | Use "Show only this repository" with a type filter and a search active.                                                                               | The URL gains the repository filter, other filters remain, and the timeline shows only that repository.                                                                                                     |
| C11 | Run the backfill on a fixture, interrupt it by a rate limit, run it again to completion, then run it a third time.                                    | The second run finishes the remaining items; the result equals an uninterrupted run; the third run makes no requests and leaves dataset bytes unchanged; no event fact changes.                             |
| C12 | Backfill a deleted PR, a private repository, and a comment by another author.                                                                         | Each is reported in the summary; none gets published detail; no text is fabricated.                                                                                                                         |
| C13 | Synchronize a day with a new PR, then synchronize again after the PR description was edited on GitHub.                                                | The first text and its capture date remain published; repository metadata for that day's repositories is refreshed with the new date.                                                                       |
| C14 | Remove an event with `timeline:remove`.                                                                                                               | The event and its detail disappear from public files and analysis output; originals remain in the acervo.                                                                                                   |
| C15 | Rebuild offline and validate public files; then alter, delete, and add a detail file.                                                                 | Rebuild is deterministic; each alteration is rejected by validation.                                                                                                                                        |
| C16 | Load public data with an unsupported version.                                                                                                         | The unsupported-version diagnostic appears, no monthly data is requested, and published snapshots remain intact.                                                                                            |
| C17 | Search for a word that appears only in a PR description.                                                                                              | No result, exactly as before this feature.                                                                                                                                                                  |

## 11. Rejected alternatives

- **Side panel or bottom sheet for details.** Rejected: it covers the list on mobile and loses the reading position.
- **Repository card with description only.** Rejected by the maintainer, who chose to include language, topics, and star count.
- **Plain text rendering.** Rejected: Markdown descriptions become hard to read with visible syntax.
- **Collecting details only for new events.** Rejected: about 9 in 10 current rows would never have details.
- **Keeping detail text in sync with later GitHub edits.** Rejected: the timeline records what happened, and syncing would require revisiting all history on every collection.
- **Searching detail text.** Deferred: it would require downloading every detail file for each search.
- **Publishing other people's comments or descriptions.** Rejected: it republishes third-party content on a public site.
