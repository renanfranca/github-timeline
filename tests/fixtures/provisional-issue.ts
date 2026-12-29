import { join } from 'node:path'

import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize } from '../../scripts/timeline/synchronize'

import { read } from './context-store'
import { reply } from './github-routes'
import { renan } from './public-activity'
import { day, searchBody, syncRouteClient } from './sync-harness'

export const timestamp = '2026-12-19T12:00:00Z'

export const now = Date.parse('2026-12-20T12:00:00Z')

export const period = day('2026-12-19')

export const provisionalId = 'repo:example/project:issue_opened:8'

export const officialId = 'repo:42:issue_opened:8'

export const hit = {
  number: 8,
  user: renan,
  title: 'Search title',
  created_at: timestamp,
  repository_url: 'https://api.github.com/repos/example/project',
  body: 'Original search body',
}

export function issueEvent(id: string, issue: Record<string, unknown>, fields = {}) {
  return {
    id,
    type: 'IssuesEvent',
    actor: renan,
    repo: { id: 42, name: 'Example/Project' },
    created_at: timestamp,
    payload: { action: 'opened', issue: { number: 8, created_at: timestamp, ...issue } },
    ...fields,
  }
}

export const raw = issueEvent('800', {
  title: 'Events title',
  body: 'Original feed body',
})

// Search and the feed answer, while every repository refuses anonymous requests.
export const unavailableRepository = (hits: unknown[], feed: unknown[]) =>
  syncRouteClient(
    {
      '*/events/public': feed,
      '/search/issues is:issue': searchBody(hits),
      '/repos/*': reply(429, { 'retry-after': '3600' }),
    },
    { token: 'fixture-token' },
  )

export function published(store: SnapshotStore, root: string): unknown {
  const target = join(root, 'public')
  store.prepare(target)
  return read(target, 'manifest.json').months[0].count
}

export const onlySearch = { hits: [hit], feed: [] }

export const onlyFeed = { hits: [], feed: [raw] }

type Run = { hits: unknown[]; feed: unknown[] }

// Opens the store again, as a new process would.
export function collect(
  root: string,
  { hits, feed }: Run,
  interval: 'recent' | typeof period,
) {
  const { client } = unavailableRepository(hits, feed)
  return synchronize(new SnapshotStore(root), client, interval, { now })
}
