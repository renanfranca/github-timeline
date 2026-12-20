import { civilDate, localDate, utcBounds, type Period } from '../../src/timeline/calendar'
import type { Coverage } from '../../src/timeline/dataset'
import { type TimelineEvent } from '../../src/timeline/events'
import { array, GitHubRest, nextPage, object } from './adapters/github-rest'
import { normalizeEvent, normalizeSearch, sourceTimestamp } from './normalize'
import { confirmedUnavailable } from './visibility'
import { KnownEvents } from './known-events'
import { SnapshotStore } from './adapters/snapshot-store'

export type Acquisition = { events: TimelineEvent[]; coverage: Coverage[]; failed: boolean }
type Bounds = { start: string; end: string }
const dayMs = 86400000

function periodOf(bounds: Bounds): Period {
  return { kind: 'interval', from: localDate(bounds.start), to: localDate(new Date(Date.parse(bounds.end) - 1).toISOString()) }
}

function inBounds(event: TimelineEvent, bounds: Bounds): boolean {
  const instant = Date.parse(event.timestamp)
  return instant >= Date.parse(bounds.start) && instant < Date.parse(bounds.end)
}

function acquisitionCoverage(source: Coverage['source'], bounds: Bounds, status: Coverage['status'], reasons: string[]): Coverage[] {
  const period = periodOf(bounds)
  if (status !== 'consulted') return [{ source, from: period.from, to: period.to, status, reasons }]
  const full = utcBounds(period)
  const records: Coverage[] = []
  let { from, to } = period
  const partial = (day: string): Coverage => ({ source, from: day, to: day, status: 'partial', reasons: [...reasons, 'partial-day'] })
  if (Date.parse(bounds.start) > Date.parse(full.start)) {
    records.push(partial(from))
    from = civilDate(from).add({ days: 1 }).toString()
  }
  if (from <= to && Date.parse(bounds.end) < Date.parse(full.end)) {
    records.push(partial(to))
    to = civilDate(to).subtract({ days: 1 }).toString()
  }
  if (from <= to) records.push({ source, from, to, status, reasons })
  return records
}

const searches = [
  { action: 'pr_opened', path: '/search/issues', qualifier: 'is:pr', field: 'created' },
  { action: 'pr_merged', path: '/search/issues', qualifier: 'is:pr is:merged', field: 'merged' },
  { action: 'issue_opened', path: '/search/issues', qualifier: 'is:issue', field: 'created' },
  { action: 'commit', path: '/search/commits', qualifier: '', field: 'author-date' },
] as const

async function searchWindow(client: GitHubRest, query: typeof searches[number], from: string, to: string, consume: (item: unknown) => Promise<void>): Promise<boolean> {
  const q = ['is:public', query.qualifier, 'author:renanfranca', query.field + ':' + from + '..' + to].filter(Boolean).join(' ')
  let next: string | undefined = query.path + '?' + new URLSearchParams({ q, per_page: '100' })
  let page = 0
  let complete = true
  let seen = 0
  let expected = 0
  while (next && page++ < 10) {
    const response = await client.request(next)
    const result = object(response.body)
    if (typeof result.total_count !== 'number' || typeof result.incomplete_results !== 'boolean') throw new Error('Invalid GitHub search response')
    if ((result.total_count > 1000 || result.incomplete_results) && from < to) {
      const start = civilDate(from)
      const middle = start.add({ days: Math.floor(start.until(civilDate(to)).days / 2) })
      const left = await searchWindow(client, query, from, middle.toString(), consume)
      const right = await searchWindow(client, query, middle.add({ days: 1 }).toString(), to, consume)
      return left && right
    }
    if (result.total_count > 1000 || result.incomplete_results) complete = false
    const items = array(result.items)
    expected = Math.max(expected, result.total_count)
    seen += items.length
    for (const item of items) await consume(item)
    next = nextPage(response.headers)
  }
  return complete && !next && seen >= expected
}

export async function acquireSearch(client: GitHubRest, period: Period, known = new KnownEvents(), bounds = utcBounds(period)): Promise<Acquisition> {
  const events: TimelineEvent[] = []
  const reasons = new Set<string>(['search-index-and-default-branch-limits'])
  let failed = false
  for (const query of searches) {
    try {
      const from = query.action === 'commit' ? civilDate(bounds.start.slice(0, 10)).subtract({ days: 1 }).toString() : bounds.start.slice(0, 10)
      const to = query.action === 'commit' ? civilDate(bounds.end.slice(0, 10)).add({ days: 1 }).toString() : bounds.end.slice(0, 10)
      const complete = await searchWindow(client, query, from, to, async hit => {
        try {
          const event = await normalizeSearch(client, hit, query.action, known)
          if (event && inBounds(event, bounds)) { events.push(event); known.add([event]) }
        } catch (error) {
          if (!confirmedUnavailable(error)) failed = true
          reasons.add('unverified-resource')
        }
      })
      if (!complete) {
        failed = true
        reasons.add('search-incomplete')
      }
    } catch {
      failed = true
      reasons.add('search-failed')
    }
  }
  return { events, failed, coverage: acquisitionCoverage('rest-search', bounds, failed || reasons.size > 1 ? 'partial' : 'consulted', [...reasons].sort()) }
}

type PollPage = { url: string; etag?: string; next?: string; count: number; reasons: string[] }
export type PollState = { from: string; to: string; start: string; end: string; pages: PollPage[]; nextPollAt: number; lastSuccessfulAt: number }

export async function acquireEvents(client: GitHubRest, period: Period, previous: PollState | undefined, now = Date.now(), known = new KnownEvents(), bounds = utcBounds(period), recent = false): Promise<Acquisition & { state?: PollState; completed?: boolean }> {
  const events: TimelineEvent[] = []
  const reasons = new Set<string>(['events-retention-limit'])
  let failed = false
  let count = 0
  let next: string | undefined = 'https://api.github.com/users/renanfranca/events/public?per_page=100'
  const pages: PollPage[] = []
  let nextPollAt = now
  const oldest = now - 30 * dayMs
  const missed = Date.parse(bounds.start) < oldest
  if (previous && now < previous.nextPollAt) {
    return { events, failed: true, coverage: [{ source: 'rest-events', from: period.from, to: period.to, status: 'deferred', reasons: ['events-poll-deferred'] }], state: previous }
  }
  try {
    while (next && pages.length < 3) {
      const url: string = next
      const cached = previous?.start === bounds.start && previous.end === bounds.end ? previous.pages.find(page => page.url === url) : undefined
      const response = await client.request(url, cached?.etag)
      const interval = Number(response.headers.get('x-poll-interval'))
      if (Number.isFinite(interval) && interval > 0) nextPollAt = Math.max(nextPollAt, now + interval * 1000)
      if (response.status === 304) {
        if (!cached) throw new Error('Conditional response without known successful state')
        pages.push(cached)
        count += cached.count
        cached.reasons.forEach(reason => reasons.add(reason))
        next = cached.next
        continue
      }
      const items = array(response.body)
      const pageReasons = new Set<string>()
      for (const item of items) {
        try {
          const raw = object(item)
          const day = localDate(sourceTimestamp(raw.created_at))
          const lower = civilDate(period.from).subtract({ days: 1 }).toString()
          const upper = civilDate(period.to).add({ days: 1 }).toString()
          const hasCommitList = raw.type === 'PushEvent' && Array.isArray(object(raw.payload).commits)
          if (!recent && !hasCommitList && (day < lower || day > upper)) continue
          if (recent && (Date.parse(sourceTimestamp(raw.created_at)) < oldest || Date.parse(sourceTimestamp(raw.created_at)) >= now)) continue
          const result = await normalizeEvent(client, item, 'rest-events', known)
          const selected = result.events.filter(event => recent ? Date.parse(event.timestamp) < now : inBounds(event, bounds))
          events.push(...selected)
          known.add(selected)
          result.gaps.forEach(reason => pageReasons.add(reason))
          if (result.gaps.some(reason => reason.startsWith('unverified'))) failed = true
        } catch (error) {
          if (!confirmedUnavailable(error)) failed = true
          pageReasons.add('unverified-resource')
        }
      }
      next = nextPage(response.headers)
      count += items.length
      pages.push({ url, etag: response.headers.get('etag') ?? undefined, next, count: items.length, reasons: [...pageReasons].sort() })
      pageReasons.forEach(reason => reasons.add(reason))
    }
  } catch {
    failed = true
    reasons.add('events-failed')
  }
  if (count >= 300 || next) reasons.add('events-capacity-limit')
  const state = failed ? previous : { from: period.from, to: period.to, ...bounds, pages, nextPollAt, lastSuccessfulAt: now }
  const coverage: Coverage[] = []
  if (missed) {
    const gapEnd = new Date(Math.min(oldest, Date.parse(bounds.end))).toISOString()
    coverage.push(...acquisitionCoverage('rest-events', { start: bounds.start, end: gapEnd }, 'partial', ['events-missed-window', 'events-retention-limit']))
  }
  if (Date.parse(bounds.end) > oldest) {
    const available = { ...bounds, start: missed ? new Date(oldest).toISOString() : bounds.start }
    const limitations = [...reasons].sort()
    if (missed && localDate(available.start) === coverage.at(-1)?.to) limitations.push('events-missed-window')
    coverage.push(...acquisitionCoverage('rest-events', available, reasons.size > 1 || failed ? 'partial' : 'consulted', limitations))
  }
  return { events, failed, state, completed: !failed, coverage }
}

export type CollectorState = { poll?: PollState; retryAt?: number }
export async function synchronize(store: SnapshotStore, client: GitHubRest, period: Period | 'recent', state: CollectorState = {}, now = Date.now()) {
  const previous = store.recover()
  const known = new KnownEvents(previous.events, previous.manifest.collector.exclusions)
  const recent = period === 'recent'
  const end = new Date(now).toISOString()
  const boundsFor = (source: 'rest-events' | 'rest-search'): Bounds => {
    if (period !== 'recent') {
      const bounds = utcBounds(period)
      if (Date.parse(bounds.start) >= now) throw new Error('Acquisition interval is in the future')
      return { start: bounds.start, end: Date.parse(bounds.end) > now ? end : bounds.end }
    }
    const checkpoint = previous.manifest.collector.checkpoints[source]
    const start = checkpoint ? Math.min(Date.parse(checkpoint), now) - 2 * dayMs : now - 30 * dayMs
    return { start: new Date(start).toISOString(), end }
  }
  const eventsBounds = boundsFor('rest-events')
  const searchBounds = boundsFor('rest-search')
  let result: Acquisition & { state?: PollState; completed?: boolean }
  let search: Acquisition
  try {
    const identity = await client.detail('/users/renanfranca')
    if (identity.login !== 'renanfranca' || identity.id !== 6011616 || identity.created_at !== '2013-11-22T16:03:44Z') throw new Error('GitHub account identity mismatch')
    result = await acquireEvents(client, periodOf(eventsBounds), state.poll, now, known, eventsBounds, recent)
    search = await acquireSearch(client, periodOf(searchBounds), known, searchBounds)
  } catch {
    const failedCoverage = (source: 'rest-events' | 'rest-search', bounds: Bounds) => acquisitionCoverage(source, bounds, 'deferred', ['identity-or-acquisition-failed'])
    result = { events: [], failed: true, coverage: failedCoverage('rest-events', eventsBounds), state: state.poll }
    search = { events: [], failed: true, coverage: failedCoverage('rest-search', searchBounds) }
  }
  const snapshot = store.update({
    events: [...result.events, ...search.events],
    preserveExisting: true,
    checkpoints: recent ? {
      ...(!search.failed ? { 'rest-search': end } : {}),
      ...(result.completed ? { 'rest-events': end } : {}),
    } : undefined,
    coverage: [...result.coverage, ...search.coverage],
    successful: !result.failed || !search.failed || result.events.length > 0 || search.events.length > 0,
  })
  return {
    snapshot,
    failed: result.failed || search.failed || snapshot.conflicts.length > 0,
    state: {
      poll: result.state,
      retryAt: client.retryAt || undefined,
    },
  }
}
