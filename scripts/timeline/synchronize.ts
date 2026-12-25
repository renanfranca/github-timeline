import { civilDate, eligibleDay, localDate, shiftDay, utcBounds, type Period } from '../../src/timeline/calendar'
import type { Coverage } from '../../src/timeline/dataset'
import type { TimelineEvent } from '../../src/timeline/events'
import { array, GitHubRest, nextPage, object } from './adapters/github-rest'
import { normalizeEvent, normalizeSearch, sourceTimestamp, identity } from './normalize'
import { confirmedUnavailable, explicitlyPrivate } from './visibility'
import { recoverLegacy } from './recover-legacy'
import { captureContext, repositoryHash, repositoryKey, type ContextSummary } from './context'
import { logicalHash } from './known-events'
import { Evidence } from './evidence'
import { isSourceObject, type Capture } from './adapters/source-store'
import { subjectId } from '../../src/timeline/events'
import { KnownEvents } from './known-events'
import { SnapshotStore } from './adapters/snapshot-store'
import { historyConfig, missingRanges, pendingSlice, unionRanges, type DayRange } from './day-progress'

export type Acquisition = { events: TimelineEvent[]; captures: Capture[]; coverage: Coverage[]; failed: boolean; settled: DayRange[] }
type Bounds = { start: string; end: string }
type RestSource = 'rest-events' | 'rest-search'
const dayMs = 86400000

function periodOf(bounds: Bounds): Period {
  return { kind: 'interval', from: localDate(bounds.start), to: localDate(new Date(Date.parse(bounds.end) - 1).toISOString()) }
}

function inBounds(timestamp: string, bounds: Bounds): boolean {
  const instant = Date.parse(timestamp)
  return instant >= Date.parse(bounds.start) && instant < Date.parse(bounds.end)
}

const searches = [
  { action: 'pr_opened', path: '/search/issues', qualifier: 'is:pr', field: 'created' },
  { action: 'pr_merged', path: '/search/issues', qualifier: 'is:pr is:merged', field: 'merged' },
  { action: 'issue_opened', path: '/search/issues', qualifier: 'is:issue', field: 'created' },
  { action: 'commit', path: '/search/commits', qualifier: '', field: 'author-date' },
] as const

// Every selected civil day has independent coverage and settlement. A day may
// be fully processed despite an inherent source limitation.
class Outcomes {
  private readonly days = new Map<string, { reasons: Set<string>; failed: boolean; partial: boolean }>()
  constructor(private readonly source: RestSource, bounds: Bounds, limitation: string, ranges: DayRange[] = [periodOf(bounds)]) {
    for (const range of unionRanges(ranges)) {
      for (let day = range.from; day <= range.to; day = shiftDay(day, 1)) {
        const full = utcBounds({ kind: 'date', from: day, to: day })
        const partial = Date.parse(bounds.start) > Date.parse(full.start) || Date.parse(bounds.end) < Date.parse(full.end)
        this.days.set(day, { reasons: new Set([limitation, ...(partial ? ['partial-day'] : [])]), failed: false, partial })
      }
    }
  }

  note(range: DayRange, reason: string, failed = false) {
    for (const [day, outcome] of this.days) {
      if (day < range.from || day > range.to) continue
      outcome.reasons.add(reason)
      outcome.failed ||= failed
    }
  }

  finish(events: TimelineEvent[], captures: Capture[]): Acquisition {
    const coverage: Coverage[] = []
    const settled: DayRange[] = []
    let failed = false
    for (const [day, outcome] of this.days) {
      const reasons = [...outcome.reasons].sort()
      const status = outcome.failed || outcome.partial || reasons.length > 1 ? 'partial' : 'consulted'
      const last = coverage.at(-1)
      if (last && shiftDay(last.to, 1) === day && last.status === status && last.reasons.join() === reasons.join()) last.to = day
      else coverage.push({ source: this.source, from: day, to: day, status, reasons })
      if (!outcome.failed && !outcome.partial) settled.push({ from: day, to: day })
      failed ||= outcome.failed
    }
    return { events, captures, coverage, settled: unionRanges(settled), failed }
  }
}

async function searchWindow(
  client: GitHubRest, query: typeof searches[number], bounds: Bounds,
  consume: (item: unknown, bounds: Bounds, capturedAt: string) => Promise<void>, outcomes: Outcomes,
): Promise<void> {
  const period = periodOf(bounds)
  const from = bounds.start.replace(/\.\d+Z$/, 'Z')
  const to = new Date(Date.parse(bounds.end) - 1).toISOString().replace(/\.\d+Z$/, 'Z')
  const q = ['is:public', query.qualifier, 'author:renanfranca', query.field + ':' + from + '..' + to].filter(Boolean).join(' ')
  let next: string | undefined = query.path + '?' + new URLSearchParams({ q, per_page: '100' })
  let page = 0
  let complete = true
  let seen = 0
  let expected = 0
  try {
    while (next && page++ < 10) {
      const response = await client.request(next)
      const result = object(response.body)
      if (typeof result.total_count !== 'number' || typeof result.incomplete_results !== 'boolean') throw new Error('Invalid GitHub search response')
      if ((result.total_count > 1000 || result.incomplete_results) && period.from < period.to) {
        const start = civilDate(period.from)
        const middle = start.add({ days: Math.floor(start.until(civilDate(period.to)).days / 2) }).toString()
        const split = utcBounds({ kind: 'date', from: middle, to: middle }).end
        await searchWindow(client, query, { start: bounds.start, end: split }, consume, outcomes)
        await searchWindow(client, query, { start: split, end: bounds.end }, consume, outcomes)
        return
      }
      if (result.total_count > 1000 || result.incomplete_results) complete = false
      const items = array(result.items)
      expected = Math.max(expected, result.total_count)
      seen += items.length
      for (const item of items) await consume(item, bounds, response.capturedAt)
      next = nextPage(response.headers, next)
    }
    if (!complete || next || seen < expected) outcomes.note(period, 'search-incomplete', true)
  } catch {
    outcomes.note(period, 'search-failed', true)
  }
}

function candidateTimestamp(value: unknown, action: typeof searches[number]['action']): string | undefined {
  const hit = object(value)
  const date = action === 'commit' ? object(object(hit.commit ?? {}).author ?? {}).date
    : action === 'pr_merged' ? object(hit.pull_request ?? {}).merged_at : hit.created_at
  return typeof date === 'string' && Number.isFinite(Date.parse(date)) ? date : undefined
}

export async function acquireSearch(client: GitHubRest, period: Period, known = new KnownEvents(), bounds = utcBounds(period)): Promise<Acquisition> {
  const events: TimelineEvent[] = []
  const captures: Capture[] = []
  const outcomes = new Outcomes('rest-search', bounds, 'search-index-and-default-branch-limits')
  for (const query of searches) {
    await searchWindow(client, query, bounds, async (hit, selected, capturedAt) => {
      let affected: DayRange = periodOf(selected)
      const evidence = new Evidence(client, capturedAt)
      let relevant = false
      let timestamp: string | undefined
      let candidate: TimelineEvent | undefined
      let retryable = false
      known.suppressed = false
      try {
        const raw = object(hit)
        if (explicitlyPrivate(raw)) return
        const account = query.action === 'commit' ? raw.author : raw.user
        relevant = !account || identity(account).id === subjectId
        if (!relevant) return
        const candidateTime = candidateTimestamp(hit, query.action)
        if (candidateTime && !inBounds(candidateTime, selected)) { relevant = false; return }
        if (candidateTime) affected = { from: localDate(candidateTime), to: localDate(candidateTime) }
        timestamp = candidateTime
        candidate = await normalizeSearch(client, hit, query.action, known, evidence)
        if (candidate && inBounds(candidate.timestamp, selected)) {
          relevant = true
          timestamp ??= candidate.timestamp
          events.push(candidate)
          known.add([candidate])
          if (evidence.optionalFailure) outcomes.note(affected, 'optional-detail-unavailable')
        }
        if (relevant && !candidate && !known.suppressed) {
          retryable = true
          outcomes.note(affected, 'unverified-resource', true)
        }
      } catch (error) {
        retryable = relevant || !confirmedUnavailable(error)
        outcomes.note(affected, 'unverified-resource', retryable)
      } finally {
        if (relevant && (!timestamp || inBounds(timestamp, selected))) {
          const raw = object(hit)
          const rawKey = raw.id ?? raw.sha ?? raw.number
          const key = typeof rawKey === 'string' || typeof rawKey === 'number' ? String(rawKey) : 'unresolved'
          const rawScope = candidate?.repository.name ?? raw.repository_url ?? (isSourceObject(raw.repository) ? raw.repository.full_name : undefined)
          const scope = typeof rawScope === 'string' ? rawScope : 'unresolved'
          const records = evidence.captures('rest-search', query.action + ':' + scope + ':' + key, raw, {
            timestamp: timestamp ?? selected.start, events: candidate ? [candidate] : [], suppressed: known.suppressed, retryable,
            gaps: retryable ? ['unverified-resource'] : evidence.optionalFailure ? ['optional-detail-unavailable'] : [],
          })
          captures.push(...records.map(record => timestamp ? record : { ...record, actionRange: periodOf(selected), dateUnknown: true }))
        }
      }
    }, outcomes)
  }
  return outcomes.finish(events, captures)
}

export type PollState = { nextPollAt: number }
export type CollectorState = { poll?: PollState; retryAt?: number; publicRetryAt?: number }

export async function acquireEvents(
  client: GitHubRest, period: Period, previous: PollState | undefined, now = Date.now(),
  known = new KnownEvents(), bounds = utcBounds(period), ranges: DayRange[] = [periodOf(bounds)],
): Promise<Acquisition & { state?: PollState }> {
  const events: TimelineEvent[] = []
  const captures: Capture[] = []
  const outcomes = new Outcomes('rest-events', bounds, 'events-retention-limit', ranges)
  const retention = now - 30 * dayMs
  if (Date.parse(bounds.start) < retention) {
    outcomes.note({ from: period.from, to: localDate(new Date(retention).toISOString()) }, 'events-missed-window')
  }
  if (Date.parse(bounds.end) <= retention) return { ...outcomes.finish(events, captures), state: previous }
  if (previous && now < previous.nextPollAt) {
    outcomes.note(period, 'events-poll-deferred', true)
    return { ...outcomes.finish(events, captures), state: previous }
  }
  let oldest: string | undefined
  let count = 0
  let next: string | undefined = '/users/renanfranca/events/public?per_page=100'
  try {
    for (let page = 0; next && page < 3; page++) {
      const response = await client.request(next)
      const items = array(response.body)
      if (page > 0 && !items.length) throw new Error('Missing Events page')
      for (const item of items) {
        let affected: DayRange = period
        const evidence = new Evidence(client, response.capturedAt)
        let relevant = false
        let timestamp: string | undefined
        let projected: TimelineEvent[] = []
        let retryable = false
        let gaps: string[] = []
        known.suppressed = false
        try {
          const raw = object(item)
          timestamp = sourceTimestamp(raw.created_at)
          const day = localDate(timestamp)
          if (!oldest || day < oldest) oldest = day
          if (!inBounds(timestamp, bounds) || !ranges.some(range => day >= range.from && day <= range.to)) continue
          affected = { from: day, to: day }
          if (explicitlyPrivate(raw) || identity(raw.actor).id !== subjectId) continue
          relevant = true
          const result = await normalizeEvent(client, item, 'rest-events', known, true, evidence)
          const selected = result.events.filter(event => Date.parse(event.timestamp) < Date.parse(bounds.end))
          projected = selected
          events.push(...selected)
          known.add(selected)
          gaps = result.gaps
          retryable = gaps.some(reason => reason.startsWith('unverified'))
          result.gaps.forEach(reason => outcomes.note(affected, reason, reason.startsWith('unverified')))
        } catch (error) {
          retryable = relevant || !confirmedUnavailable(error)
          gaps = ['unverified-resource']
          outcomes.note(affected, 'unverified-resource', retryable)
        } finally {
          if (relevant && timestamp) {
            const id = object(item).id
            captures.push(...evidence.captures('rest-events', typeof id === 'string' || typeof id === 'number' ? String(id) : 'unresolved', item, { timestamp, events: projected, suppressed: known.suppressed, retryable, gaps }))
          }
        }
      }
      count += items.length
      next = nextPage(response.headers, next)
      if (oldest && oldest < period.from) { next = undefined; break }
    }
    if ((count >= 300 || next) && (!oldest || oldest >= period.from)) {
      outcomes.note({ from: period.from, to: oldest ?? period.to }, 'events-capacity-limit')
    }
  } catch {
    outcomes.note({ from: period.from, to: oldest ?? period.to }, 'events-failed', true)
  }
  const nextPollAt = Math.max(previous?.nextPollAt ?? 0, client.pollUntil)
  return { ...outcomes.finish(events, captures), state: nextPollAt ? { nextPollAt } : undefined }
}

export async function synchronize(
  store: SnapshotStore, client: GitHubRest, period: Period | 'recent', state: CollectorState = {}, now = Date.now(),
  config: { enabled?: string; from?: string } = {},
) {
  let snapshot = store.recover()
  const initialIds = new Set(snapshot.events.map(event => event.id))
  const consultedDays: DayRange[] = []
  let failed = false
  let configError: string | undefined
  let poll = state.poll
  const through = eligibleDay(new Date(now).toISOString())
  const automatic = period === 'recent'
  const anchor = snapshot.manifest.collector.recentFrom ?? through
  let history = { enabled: false, from: null as string | null }
  if (automatic) {
    try { history = historyConfig(config.enabled, config.from, through) }
    catch (error) { configError = error instanceof Error ? error.message : 'Invalid history settings' }
    snapshot = store.update({
      recentFrom: anchor,
      window: configError ? undefined : { from: history.from, through },
      recentEligible: through,
      successful: false,
    })
  }
  const runLane = async (source: RestSource, range: DayRange, bounds = utcBounds({ kind: 'interval', ...range }), forward = false, ranges = [range]) => {
    const selected: Period = { kind: 'interval', ...range }
    const known = new KnownEvents(snapshot.events, snapshot.manifest.collector.exclusions)
    for (const capture of snapshot.sources) {
      if (capture.source === 'rest-events' && capture.kind === 'original' && capture.record.type === 'PushEvent' && !capture.retryable) known.completedPushes.add(capture.identity)
    }
    let result: Acquisition
    try {
      const identity = await client.detail('/users/renanfranca')
      if (identity.login !== 'renanfranca' || identity.id !== 6011616 || identity.created_at !== '2013-11-22T16:03:44Z') throw new Error('GitHub account identity mismatch')
      if (source === 'rest-events') {
        const acquired = await acquireEvents(client, selected, poll, now, known, bounds, ranges)
        poll = acquired.state
        result = acquired
      } else result = await acquireSearch(client, selected, known, bounds)
    } catch {
      result = { events: [], captures: [], failed: true, settled: [], coverage: ranges.map(item => ({ source, ...item, status: 'deferred', reasons: ['identity-or-acquisition-failed'] })) }
    }
    consultedDays.push(...result.settled)
    const updated = store.update({
      events: result.events,
      captures: result.captures,
      preserveExisting: true,
      coverage: result.coverage,
      settled: { [source]: result.settled },
      recentEligible: forward ? through : undefined,
      successful: !result.failed || result.events.length > 0 || result.settled.length > 0,
    })
    snapshot = updated
    failed ||= result.failed || updated.conflicts.length > 0
  }
  const sources: RestSource[] = ['rest-events', 'rest-search']
  if (automatic) {
    const latestDay = { from: through, to: through }
    const dailyRange = (source: RestSource) => through >= anchor && missingRanges(latestDay, snapshot.manifest.collector.settled[source]).length ? latestDay : undefined
    const recoveryRange = (source: RestSource) => pendingSlice({ from: anchor, to: shiftDay(through, -1) }, snapshot.manifest.collector.settled[source])
    const searchDay = dailyRange('rest-search')
    if (searchDay) await runLane('rest-search', searchDay, undefined, true)

    const eventsRanges = [recoveryRange('rest-events'), dailyRange('rest-events')].filter((range): range is DayRange => range !== undefined)
    if (eventsRanges.length) {
      const combined = { from: eventsRanges[0].from, to: eventsRanges[eventsRanges.length - 1].to }
      await runLane('rest-events', combined, undefined, true, eventsRanges)
    }
    const searchRecovery = recoveryRange('rest-search')
    if (searchRecovery) await runLane('rest-search', searchRecovery, undefined, true)
    const forwardPending = sources.some(source => missingRanges({ from: anchor, to: through }, snapshot.manifest.collector.settled[source]).length > 0)
    if (!failed && !forwardPending && client.retryAt <= now && history.enabled && history.from) {
      const range = pendingSlice({ from: history.from, to: shiftDay(anchor, -1) }, snapshot.manifest.collector.settled['rest-search'], true)
      if (range) {
        const old = utcBounds({ kind: 'interval', ...range })
        if (Date.parse(old.end) <= now - 30 * dayMs) {
          snapshot = store.update({
            coverage: [{ source: 'rest-events', ...range, status: 'partial', reasons: ['events-missed-window', 'events-retention-limit'] }],
            settled: { 'rest-events': [range] },
            successful: false,
          })
        }
        await runLane('rest-search', range)
      }
      if (client.retryAt <= now) {
        const recovery = await recoverLegacy(store, snapshot, client, {
          from: history.from, through, now, poll,
          search: (period, known) => acquireSearch(client, period, known),
          feed: (period, state, known) => acquireEvents(client, period, state, now, known),
        })
        snapshot = recovery.snapshot
        poll = recovery.poll
        failed ||= recovery.failed
      }
    }
  } else {
    const bounds = utcBounds(period)
    if (Date.parse(bounds.start) >= now) throw new Error('Acquisition interval is in the future')
    if (Date.parse(bounds.end) > now) bounds.end = new Date(now).toISOString()
    for (const source of sources) await runLane(source, periodOf(bounds), bounds)
  }
  // Context capture never changes the synchronization outcome or blocks publication.
  let context: ContextSummary | undefined
  try {
    const pending = new Set(snapshot.manifest.context?.pending ?? [])
    const events = snapshot.events.filter(event => !initialIds.has(event.id) || pending.has(logicalHash(event.id)))
    const pendingRepositories = new Set(snapshot.manifest.context?.pendingRepositories ?? [])
    const repositories = [...new Map(snapshot.events
      .filter(event => consultedDays.some(range => event.localDate >= range.from && event.localDate <= range.to) ||
        pendingRepositories.has(repositoryHash(event.repository)))
      .map(event => [repositoryKey(event.repository), event.repository])).values()]
    const captured = await captureContext(store, snapshot, client, { events, repositories, recordPending: true }, now)
    snapshot = captured.snapshot
    context = captured.summary
  } catch { /* Context remains pending for a later synchronization or the backfill command. */ }
  return { snapshot, failed, configError, context, archiveManual: automatic && history.enabled, state: { poll, retryAt: client.retryAt || undefined, publicRetryAt: client.publicRetryAt || undefined } }
}
