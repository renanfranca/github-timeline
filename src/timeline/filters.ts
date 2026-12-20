import { parsePeriod, periodParams, type Period } from './calendar'
import { compareEvents, eventTypeSchema, type EventType, type TimelineEvent } from './events'

export type Selection = {
  period: Period
  type?: EventType | 'all'
  repo?: string
  q?: string
}

export function parseSelection(params: URLSearchParams, defaultMonth: string): Selection {
  for (const key of ['type', 'repo', 'q']) {
    if (params.getAll(key).length > 1) throw new Error('Repeated filter')
  }
  const type = params.get('type')
  const repo = params.get('repo') || undefined
  const q = params.get('q') || undefined
  if ((repo?.length ?? 0) > 250 || (q?.length ?? 0) > 1000) throw new Error('Filter too long')
  return {
    period: parsePeriod(params, defaultMonth),
    type: type === null ? undefined : type === 'all' ? 'all' : eventTypeSchema.parse(type),
    repo,
    q,
  }
}

export function selectionParams(selection: Selection): URLSearchParams {
  const params = periodParams(selection.period)
  if (selection.type) params.set('type', selection.type)
  if (selection.repo) params.set('repo', selection.repo)
  if (selection.q) params.set('q', selection.q)
  return params
}

export function filterEvents(events: TimelineEvent[], selection: Selection): TimelineEvent[] {
  const { period, type, repo, q } = selection
  return events.filter(event =>
    event.localDate >= period.from && event.localDate <= period.to &&
    (!type ? event.type !== 'fork' && event.type !== 'star' : type === 'all' || event.type === type) &&
    (!repo || event.repository.name.toLowerCase() === repo.toLowerCase()) &&
    (!q || event.subject.toLowerCase().includes(q.toLowerCase()))
  ).sort(compareEvents)
}
