import { expect, it } from 'vitest'

import { acquireSearch } from '../../scripts/timeline/synchronize'
import { eventSchema } from '../../src/timeline/events'
import { pr, renan } from '../fixtures/public-activity'
import { interval, searchQueries, searchedPullRequest } from '../fixtures/sync-harness'

it('recovers both an authored PR opening and acceptance from separate public search windows', async () => {
  const { client, calls } = searchedPullRequest(pr)
  const result = await acquireSearch(client, interval('2026-11-01', '2026-11-30'))
  const queries = searchQueries(calls)
  expect(result.failed).toBe(false)
  expect(result.settled).toEqual([{ from: '2026-11-01', to: '2026-11-30' }])
  expect(queries).toHaveLength(4)
  expect(
    queries.every(
      (query) => query.includes('is:public') && query.includes('author:renanfranca'),
    ),
  ).toBe(true)
  expect(
    queries.some((query) =>
      query.includes('merged:2026-11-01T03:00:00Z..2026-12-01T02:59:59Z'),
    ),
  ).toBe(true)
  expect(
    result.events
      .map((event) => [
        event.type,
        event.timestamp,
        event.actor.login,
        event.relationship,
      ])
      .sort(),
  ).toEqual([
    ['pr_merged', '2026-11-30T12:28:52Z', 'maintainer', 'accepted_pr'],
    ['pr_opened', '2026-11-30T12:09:08Z', 'renanfranca', 'actor'],
  ])
})

it('records an authored PR accepted by a GitHub App and settles its month', async () => {
  const { client } = searchedPullRequest({
    ...pr,
    merged_by: { id: 41898282, login: 'example-worker[bot]' },
  })

  const result = await acquireSearch(client, interval('2026-11-01', '2026-11-30'))

  expect(result.failed).toBe(false)
  expect(result.settled).toEqual([{ from: '2026-11-01', to: '2026-11-30' }])
  expect(
    result.events
      .map((event) => [
        event.type,
        event.timestamp,
        event.actor.login,
        event.relationship,
      ])
      .sort(),
  ).toEqual([
    ['pr_merged', '2026-11-30T12:28:52Z', 'example-worker[bot]', 'accepted_pr'],
    ['pr_opened', '2026-11-30T12:09:08Z', 'renanfranca', 'actor'],
  ])
})

it.each([
  ['example-worker[bot]', true],
  ['[bot]', false],
  ['a[bot]x', false],
  ['a[bot][bot]', false],
  ['a[app]', false],
])('public events with actor login %s are accepted: %s', (login, accepted) => {
  const event = {
    id: 'pr_merged:42:7',
    type: 'pr_merged',
    timestamp: '2026-11-30T12:28:52Z',
    localDate: '2026-11-30',
    actor: { id: 41898282, login },
    author: renan,
    relationship: 'accepted_pr',
    repository: { id: 42, name: 'example/project' },
    sourceRefs: [{ source: 'rest-search', id: 'example/project#7' }],
    url: pr.html_url,
    subject: 'Seed improvement',
    resource: { number: 7 },
  }

  const parsed = eventSchema.safeParse(event)

  expect(parsed.success).toBe(accepted)
})
