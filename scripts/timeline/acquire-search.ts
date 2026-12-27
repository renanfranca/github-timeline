import { civilDate, localDate, utcBounds, type Period } from '../../src/timeline/calendar'
import { subjectId, type TimelineEvent } from '../../src/timeline/events'
import { array, GitHubRest, nextPage, object, type JsonObject } from './adapters/github-rest'
import { isSourceObject, type Capture } from './adapters/source-store'
import { inBounds, Outcomes, periodOf, recordKey, type Acquisition, type Bounds } from './acquisition'
import type { DayRange } from './day-progress'
import { Evidence } from './evidence'
import { KnownEvents } from './known-events'
import { identity, normalizeSearch } from './normalize'
import { confirmedUnavailable, explicitlyPrivate } from './visibility'

const searches = [
  { action: 'pr_opened', path: '/search/issues', qualifier: 'is:pr', field: 'created' },
  { action: 'pr_merged', path: '/search/issues', qualifier: 'is:pr is:merged', field: 'merged' },
  { action: 'issue_opened', path: '/search/issues', qualifier: 'is:issue', field: 'created' },
  { action: 'commit', path: '/search/commits', qualifier: '', field: 'author-date' },
] as const

type SearchQuery = typeof searches[number]
type HitState = { affected: DayRange; relevant: boolean; timestamp?: string; candidate?: TimelineEvent; retryable: boolean }
type HitContext = { selected: Bounds; evidence: Evidence; state: HitState }

function buildSearchUrl(query: SearchQuery, bounds: Bounds): string {
  const from = bounds.start.replace(/\.\d+Z$/, 'Z')
  const to = new Date(Date.parse(bounds.end) - 1).toISOString().replace(/\.\d+Z$/, 'Z')
  const q = ['is:public', query.qualifier, 'author:renanfranca', query.field + ':' + from + '..' + to].filter(Boolean).join(' ')
  return query.path + '?' + new URLSearchParams({ q, per_page: '100' })
}

function splitMidpoint(period: Period): string {
  const start = civilDate(period.from)
  const middle = start.add({ days: Math.floor(start.until(civilDate(period.to)).days / 2) }).toString()
  return utcBounds({ kind: 'date', from: middle, to: middle }).end
}

function parseSearchPage(body: unknown): { total: number; incomplete: boolean; items: unknown[] } {
  const result = object(body)
  if (typeof result.total_count !== 'number' || typeof result.incomplete_results !== 'boolean') {
    throw new Error('Invalid GitHub search response')
  }
  return { total: result.total_count, incomplete: result.incomplete_results, items: array(result.items) }
}

function candidateTimestamp(value: unknown, action: SearchQuery['action']): string | undefined {
  const hit = object(value)
  const date = action === 'commit' ? object(object(hit.commit ?? {}).author ?? {}).date
    : action === 'pr_merged' ? object(hit.pull_request ?? {}).merged_at : hit.created_at
  return typeof date === 'string' && Number.isFinite(Date.parse(date)) ? date : undefined
}

function searchScope(raw: JsonObject, candidate: TimelineEvent | undefined): string {
  const rawScope = candidate?.repository.name ?? raw.repository_url ?? (isSourceObject(raw.repository) ? raw.repository.full_name : undefined)
  return typeof rawScope === 'string' ? rawScope : 'unresolved'
}

class SearchCollector {
  private readonly events: TimelineEvent[] = []
  private readonly captures: Capture[] = []
  private readonly outcomes: Outcomes

  constructor(private readonly client: GitHubRest, private readonly known: KnownEvents, bounds: Bounds) {
    this.outcomes = new Outcomes('rest-search', bounds, 'search-index-and-default-branch-limits')
  }

  async collect(bounds: Bounds): Promise<Acquisition> {
    for (const query of searches) await this.searchWindow(query, bounds)
    return this.outcomes.finish(this.events, this.captures)
  }

  private async searchWindow(query: SearchQuery, bounds: Bounds): Promise<void> {
    const period = periodOf(bounds)
    let next: string | undefined = buildSearchUrl(query, bounds)
    let page = 0
    let complete = true
    let seen = 0
    let expected = 0
    try {
      while (next && page++ < 10) {
        const response = await this.client.request(next)
        const parsed = parseSearchPage(response.body)
        const saturated = parsed.total > 1000 || parsed.incomplete
        if (saturated && period.from < period.to) return this.bisect(query, bounds, period)
        if (saturated) complete = false
        expected = Math.max(expected, parsed.total)
        seen += parsed.items.length
        for (const item of parsed.items) await this.consumeHit(query, item, bounds, response.capturedAt)
        next = nextPage(response.headers, next)
      }
      if (!complete || next || seen < expected) this.outcomes.note(period, 'search-incomplete', true)
    } catch {
      this.outcomes.note(period, 'search-failed', true)
    }
  }

  private async bisect(query: SearchQuery, bounds: Bounds, period: Period): Promise<void> {
    const split = splitMidpoint(period)
    await this.searchWindow(query, { start: bounds.start, end: split })
    await this.searchWindow(query, { start: split, end: bounds.end })
  }

  private async consumeHit(query: SearchQuery, hit: unknown, selected: Bounds, capturedAt: string): Promise<void> {
    const evidence = new Evidence(this.client, capturedAt)
    const state: HitState = { affected: periodOf(selected), relevant: false, retryable: false }
    this.known.suppressed = false
    try {
      await this.normalizeHit(query, hit, { selected, evidence, state })
    } catch (error) {
      state.retryable = state.relevant || !confirmedUnavailable(error)
      this.outcomes.note(state.affected, 'unverified-resource', state.retryable)
    } finally {
      this.captureHit(query, hit, { selected, evidence, state })
    }
  }

  private async normalizeHit(query: SearchQuery, hit: unknown, { selected, evidence, state }: HitContext): Promise<void> {
    const raw = object(hit)
    if (explicitlyPrivate(raw)) return
    const account = query.action === 'commit' ? raw.author : raw.user
    state.relevant = !account || identity(account).id === subjectId
    if (!state.relevant) return
    const candidateTime = candidateTimestamp(hit, query.action)
    if (candidateTime && !inBounds(candidateTime, selected)) { state.relevant = false; return }
    if (candidateTime) state.affected = { from: localDate(candidateTime), to: localDate(candidateTime) }
    state.timestamp = candidateTime
    const candidate = await normalizeSearch(this.client, hit, query.action, { known: this.known, evidence })
    state.candidate = candidate
    if (candidate && inBounds(candidate.timestamp, selected)) {
      state.relevant = true
      state.timestamp ??= candidate.timestamp
      this.events.push(candidate)
      this.known.add([candidate])
      if (evidence.optionalFailure) this.outcomes.note(state.affected, 'optional-detail-unavailable')
    }
  }

  private captureHit(query: SearchQuery, hit: unknown, { selected, evidence, state }: HitContext): void {
    if (!state.relevant || state.timestamp && !inBounds(state.timestamp, selected)) return
    const raw = object(hit)
    const key = recordKey(raw.id ?? raw.sha ?? raw.number)
    const scope = searchScope(raw, state.candidate)
    const gaps = state.retryable ? ['unverified-resource'] : evidence.optionalFailure ? ['optional-detail-unavailable'] : []
    const records = evidence.captures('rest-search', query.action + ':' + scope + ':' + key, raw, {
      timestamp: state.timestamp ?? selected.start,
      events: state.candidate ? [state.candidate] : [],
      suppressed: this.known.suppressed,
      retryable: state.retryable,
      gaps,
    })
    this.captures.push(...records.map(record => state.timestamp ? record : { ...record, actionRange: periodOf(selected), dateUnknown: true }))
  }
}

export async function acquireSearch(client: GitHubRest, period: Period, known = new KnownEvents(), bounds = utcBounds(period)): Promise<Acquisition> {
  return new SearchCollector(client, known, bounds).collect(bounds)
}
