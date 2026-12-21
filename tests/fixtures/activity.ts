import type { TimelineEvent } from '../../src/timeline/events'

export function opening(overrides: Partial<TimelineEvent> = {}): TimelineEvent {
  return {
    id: 'repo:42:pr_opened:7',
    type: 'pr_opened',
    timestamp: '2026-11-30T12:09:08Z',
    localDate: '2026-11-30',
    actor: { id: 6011616, login: 'renanfranca' },
    relationship: 'actor',
    repository: { id: 42, name: 'example/project' },
    resource: { number: 7 },
    sourceRefs: [{ source: 'rest-search', id: 'pr:7:opened' }],
    url: 'https://github.com/example/project/pull/7',
    subject: 'Add timeline',
    ...overrides,
  } as TimelineEvent
}
