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

export function parseSelection(params: URLSearchParams): Selection {
  for (const key of ['type', 'repo', 'q']) {
    if (params.getAll(key).length > 1) throw new Error('Repeated filter')
  }
  const type = params.get('type')
  const repo = params.get('repo') || undefined
  const q = params.get('q') || undefined
  if ((repo?.length ?? 0) > 250 || (q?.length ?? 0) > 1000) {
    throw new Error('Filter too long')
  }
  return {
    period: ['date', 'month', 'year', 'from', 'to'].some((key) => params.has(key))
      ? parsePeriod(params)
      : undefined,
    type:
      type === null
        ? undefined
        : type === 'all' || isSubtype(type)
          ? type
          : eventTypeSchema.parse(type),
    repo,
    q,
  }
}

export function selectionParams(selection: Selection): URLSearchParams {
  const params = selection.period ? periodParams(selection.period) : new URLSearchParams()
  if (selection.type) params.set('type', selection.type)
  if (selection.repo) params.set('repo', selection.repo)
  if (selection.q) params.set('q', selection.q)
  return params
}

export function filterEvents(
  events: TimelineEvent[],
  selection: Selection,
): TimelineEvent[] {
  const { period, type, repo, q } = selection
  return events
    .filter(
      (event) =>
        (!period || (event.localDate >= period.from && event.localDate <= period.to)) &&
        (!type
          ? event.type !== 'fork' && event.type !== 'star'
          : type === 'all' ||
            (isSubtype(type) ? subtypeMatchers[type](event) : event.type === type)) &&
        (!repo || event.repository.name.toLowerCase() === repo.toLowerCase()) &&
        (!q || event.subject.toLowerCase().includes(q.toLowerCase())),
    )
    .sort(compareEvents)
}
