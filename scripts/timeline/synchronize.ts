import { civilDate, localDate, parsePeriod, utcBounds, type Period } from '../../src/timeline/calendar'
import type { Coverage } from '../../src/timeline/dataset'
import { compareText, type TimelineEvent } from '../../src/timeline/events'
import { array, GitHubRest, nextPage, object } from './adapters/github-rest'
import { normalizeEvent, normalizeSearch, sourceTimestamp } from './normalize'
import { confirmedUnavailable, revalidatePublished } from './visibility'
import { SnapshotStore } from './adapters/snapshot-store'

export type Acquisition = { events: TimelineEvent[]; coverage: Coverage[]; failed: boolean }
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

export async function acquireSearch(client: GitHubRest, period: Period): Promise<Acquisition> {
  const events: TimelineEvent[] = []
  const reasons = new Set<string>(['search-index-and-default-branch-limits'])
  let failed = false
  const bounds = utcBounds(period)
  for (const query of searches) {
    try {
      const from = query.action === 'commit' ? civilDate(bounds.start.slice(0, 10)).subtract({ days: 1 }).toString() : bounds.start.slice(0, 10)
      const to = query.action === 'commit' ? civilDate(bounds.end.slice(0, 10)).add({ days: 1 }).toString() : bounds.end.slice(0, 10)
      const complete = await searchWindow(client, query, from, to, async hit => {
        try {
          const event = await normalizeSearch(client, hit, query.action)
          if (localDate(event.timestamp) >= period.from && localDate(event.timestamp) <= period.to) events.push(event)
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
  return { events, failed, coverage: [{ source: 'rest-search', from: period.from, to: period.to, status: failed || reasons.size > 1 ? 'partial' : 'consulted', reasons: [...reasons].sort() }] }
}

type PollPage = { url: string; etag?: string; next?: string; count: number; reasons: string[] }
export type PollState = { from: string; to: string; pages: PollPage[]; nextPollAt: number; lastSuccessfulAt: number }

export async function acquireEvents(client: GitHubRest, period: Period, previous: PollState | undefined, now = Date.now()): Promise<Acquisition & { state?: PollState }> {
  const events: TimelineEvent[] = []
  const reasons = new Set<string>(['events-retention-limit'])
  let failed = false
  let count = 0
  let next: string | undefined = 'https://api.github.com/users/renanfranca/events/public?per_page=100'
  const pages: PollPage[] = []
  let nextPollAt = now
  const oldest = now - 30 * 86400000
  if (Date.parse(utcBounds(period).start) < oldest || (previous && now - previous.lastSuccessfulAt > 30 * 86400000)) reasons.add('events-missed-window')
  if (previous && now < previous.nextPollAt) {
    return { events, failed: false, coverage: [{ source: 'rest-events', from: period.from, to: period.to, status: 'deferred', reasons: ['events-poll-deferred'] }], state: previous }
  }
  try {
    while (next && pages.length < 3) {
      const url: string = next
      const cached = previous?.from === period.from && previous.to === period.to ? previous.pages.find(page => page.url === url) : undefined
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
          if (!hasCommitList && (day < lower || day > upper)) continue
          const result = await normalizeEvent(client, item, 'rest-events')
          events.push(...result.events.filter(event => event.localDate >= period.from && event.localDate <= period.to))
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
  const state = failed ? previous : { from: period.from, to: period.to, pages, nextPollAt, lastSuccessfulAt: now }
  return {
    events, failed, state,
    coverage: [{ source: 'rest-events', from: period.from, to: period.to, status: reasons.size > 1 || failed ? 'partial' : 'consulted', reasons: [...reasons].sort() }],
  }
}

export type CollectorState = { poll?: PollState; visibilityCursor?: string; visibilityChecked?: string[]; retryAt?: number }
export async function synchronize(store: SnapshotStore, client: GitHubRest, period: Period, state: CollectorState = {}, now = Date.now()) {
  const previous = store.recover()
  const ordered = [...previous.events].sort((a, b) => compareText(a.id, b.id))
  const cursor = ordered.findIndex(event => event.id > (state.visibilityCursor ?? ''))
  const start = cursor === -1 ? 0 : cursor
  const batch = ordered.slice(start, start + 200)
  const visibility = await revalidatePublished(client, batch)
  const removed = new Set(visibility.removeIds)
  const deferred = new Set(visibility.deferredIds)
  const activeIds = new Set(ordered.map(event => event.id))
  const checked = new Set((state.visibilityChecked ?? []).filter(id => activeIds.has(id)))
  for (const event of batch) {
    if (!deferred.has(event.id)) checked.add(event.id)
    else checked.delete(event.id)
  }
  const privacyCoverage: Coverage[] = previous.manifest.months.filter(entry => entry.count > 0).map(entry => {
    const month = parsePeriod(new URLSearchParams({ month: entry.month }), '')
    const affected = previous.events.filter(event => event.localDate.startsWith(entry.month))
    const incomplete = affected.some(event => !checked.has(event.id) || deferred.has(event.id))
    return { source: 'visibility', from: month.from, to: month.to, status: incomplete ? 'deferred' : 'consulted', reasons: incomplete ? ['visibility-revalidation-pending'] : [] }
  })
  if (removed.size) store.update({ removeIds: visibility.removeIds, coverage: privacyCoverage })
  let result: Acquisition & { state?: PollState }
  let search: Acquisition
  try {
    const identity = await client.detail('/users/renanfranca')
    if (identity.login !== 'renanfranca' || identity.id !== 6011616 || identity.created_at !== '2013-11-22T16:03:44Z') throw new Error('GitHub account identity mismatch')
    result = await acquireEvents(client, period, state.poll, now)
    search = await acquireSearch(client, period)
  } catch {
    const failedCoverage = (source: 'rest-events' | 'rest-search'): Coverage => ({
      source, from: period.from, to: period.to, status: 'deferred', reasons: ['identity-or-acquisition-failed'],
    })
    result = { events: [], failed: true, coverage: [failedCoverage('rest-events')], state: state.poll }
    search = { events: [], failed: true, coverage: [failedCoverage('rest-search')] }
  }
  const snapshot = store.update({
    events: [...result.events, ...search.events],
    coverage: [...privacyCoverage, ...result.coverage, ...search.coverage],
    removeIds: visibility.removeIds,
    successful: !result.failed || !search.failed || result.events.length > 0 || search.events.length > 0 || removed.size > 0,
  })
  return {
    snapshot,
    failed: result.failed || search.failed || deferred.size > 0,
    privacyRemoved: removed.size,
    state: {
      poll: result.state,
      visibilityCursor: batch.length === 200 ? batch.at(-1)?.id : undefined,
      visibilityChecked: activeIds.size === checked.size ? undefined : [...checked].sort(),
      retryAt: client.retryAt || undefined,
    },
  }
}
