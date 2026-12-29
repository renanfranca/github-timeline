import { createHash } from 'node:crypto'

import type { Capture } from '../../scripts/timeline/adapters/source-store'
import { logicalId, type TimelineEvent } from '../../src/timeline/events'

import { opening } from './activity'
import { publicRepo } from './context-github-fakes'

type Repository = TimelineEvent['repository']
type Fields = Record<string, unknown>

export const project: Repository = { id: 42, name: 'example/project' }

// Every action has its own official number, as on GitHub.
function eventNumber(action: unknown[]): string {
  const digest = createHash('sha256').update(JSON.stringify(action)).digest('hex')
  return String(parseInt(digest.slice(0, 12), 16))
}

// Any action of a repository; what matters to its context is the type and the resource.
export function action(
  type: TimelineEvent['type'],
  resource: TimelineEvent['resource'],
  repository: Repository = project,
): TimelineEvent {
  const { actor } = opening()
  const number = eventNumber([type, resource, repository])
  const event = opening({
    id: 'event:' + number,
    type,
    resource,
    repository,
    url: 'https://github.com/' + repository.name,
    sourceRefs: [{ source: 'gharchive', id: number }],
    ...(type === 'commit' ? { relationship: 'author', author: actor } : {}),
  } as Partial<TimelineEvent>)
  return { ...event, id: logicalId(event) }
}

export function observation(record: Fields, overrides: Partial<Capture> = {}): Capture {
  return {
    source: 'rest-search',
    identity: '/repos/example/project',
    day: '2026-12-01',
    capturedAt: '2026-12-01T12:00:00Z',
    kind: 'detail',
    events: [],
    record: { ...publicRepo(42, 'example/project'), ...record },
    ...overrides,
  }
}
