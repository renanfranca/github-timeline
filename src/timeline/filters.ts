import { parsePeriod, periodParams, type Period } from './calendar'
import {
  compareEvents,
  eventTypeSchema,
  type EventType,
  type TimelineEvent,
} from './events'

function reviewOutcomeMatches(event: TimelineEvent, outcome: string): boolean {
  switch (event.type) {
    case 'review':
      return event.resource.outcome === outcome
  }
  return false
}

const subtypeMatchers = {
  pr_merged_by_me: (event): boolean =>
    event.type === 'pr_merged' && event.relationship === 'actor',
  pr_accepted: (event): boolean => event.relationship === 'accepted_pr',
  repository_created: (event): boolean =>
    event.type === 'ref_created' && event.resource.kind === 'repository',
  repository_deleted: (event): boolean =>
    event.type === 'ref_deleted' && event.resource.kind === 'repository',
  branch_created: (event): boolean =>
    event.type === 'ref_created' && event.resource.kind === 'branch',
  branch_deleted: (event): boolean =>
    event.type === 'ref_deleted' && event.resource.kind === 'branch',
  tag_created: (event): boolean =>
    event.type === 'ref_created' && event.resource.kind === 'tag',
  tag_deleted: (event): boolean =>
    event.type === 'ref_deleted' && event.resource.kind === 'tag',
  review_approved: (event): boolean => reviewOutcomeMatches(event, 'APPROVED'),
  review_changes_requested: (event): boolean =>
    reviewOutcomeMatches(event, 'CHANGES_REQUESTED'),
  review_commented: (event): boolean => reviewOutcomeMatches(event, 'COMMENTED'),
  review_dismissed: (event): boolean => reviewOutcomeMatches(event, 'DISMISSED'),
} satisfies Record<string, (event: TimelineEvent) => boolean>

type ActivitySubtype = keyof typeof subtypeMatchers
export type ActivityFilter = EventType | ActivitySubtype | 'all'

function isSubtype(value: string): value is ActivitySubtype {
  return Object.hasOwn(subtypeMatchers, value)
}

export type Selection = {
  period?: Period
  type?: ActivityFilter
  repo?: string
  q?: string
}

function checkFilters(params: URLSearchParams): void {
  if (['type', 'repo', 'q'].some((key) => params.getAll(key).length > 1)) {
    throw new Error('Repeated filter')
  }
  const lengthOf = (key: string): number => params.get(key)?.length ?? 0
  if (lengthOf('repo') > 250 || lengthOf('q') > 1000) throw new Error('Filter too long')
}

function parseSelectedPeriod(params: URLSearchParams): Period | undefined {
  const keys = ['date', 'month', 'year', 'from', 'to']
  return keys.some((key) => params.has(key)) ? parsePeriod(params) : undefined
}

function parseType(type: string | null): ActivityFilter | undefined {
  if (type === null) return undefined
  return type === 'all' || isSubtype(type) ? type : eventTypeSchema.parse(type)
}

export function parseSelection(params: URLSearchParams): Selection {
  checkFilters(params)
  return {
    period: parseSelectedPeriod(params),
    type: parseType(params.get('type')),
    repo: params.get('repo') || undefined,
    q: params.get('q') || undefined,
  }
}

export function selectionParams(selection: Selection): URLSearchParams {
  const params = selection.period ? periodParams(selection.period) : new URLSearchParams()
  if (selection.type) params.set('type', selection.type)
  if (selection.repo) params.set('repo', selection.repo)
  if (selection.q) params.set('q', selection.q)
  return params
}

function inPeriod(event: TimelineEvent, period: Period | undefined): boolean {
  return !period || (event.localDate >= period.from && event.localDate <= period.to)
}

function ofType(event: TimelineEvent, type: ActivityFilter | undefined): boolean {
  if (!type) return event.type !== 'fork' && event.type !== 'star'
  if (type === 'all') return true
  return isSubtype(type) ? subtypeMatchers[type](event) : event.type === type
}

function inRepository(event: TimelineEvent, repo: string | undefined): boolean {
  return !repo || event.repository.name.toLowerCase() === repo.toLowerCase()
}

function mentions(event: TimelineEvent, q: string | undefined): boolean {
  return !q || event.subject.toLowerCase().includes(q.toLowerCase())
}

export function filterEvents(
  events: TimelineEvent[],
  { period, type, repo, q }: Selection,
): TimelineEvent[] {
  return events
    .filter(
      (event) =>
        inPeriod(event, period) &&
        ofType(event, type) &&
        inRepository(event, repo) &&
        mentions(event, q),
    )
    .sort(compareEvents)
}
