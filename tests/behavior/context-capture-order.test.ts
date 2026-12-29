import { expect, it } from 'vitest'

import { backfillContext } from '../../scripts/timeline/context'
import type { TimelineEvent } from '../../src/timeline/events'
import {
  clientFor,
  described,
  issues,
  newStore,
  now,
  replies,
} from '../fixtures/backfill-replies'
import { action, observation } from '../fixtures/context-activity'
import { exhausted, publicRepo } from '../fixtures/context-github-fakes'
import { reply, type ClientOptions, type Routes } from '../fixtures/github-routes'

it('checks repositories and their resources in a stable order', async () => {
  const names = ['example/zeta', 'example/Under_score', 'example/undersea']
  const events = names.flatMap((name, index) =>
    [9, 10].map((number) => ({
      ...action('issue_opened', { number }, { name }),
      timestamp: `2026-11-30T1${9 - index}:00:00Z`,
    })),
  )
  const { asked, client } = clientFor(
    Object.fromEntries(names.map((name) => ['/repos/' + name, publicRepo(1, name)])),
  )

  await backfillContext(newStore(events), client, undefined, now)

  expect(asked()).toEqual(
    ['example/Under_score', 'example/undersea', 'example/zeta'].flatMap((name) =>
      ['', '/issues/10', '/issues/9'].map((path) => '/repos/' + name + path),
    ),
  )
})

it.each([
  ['pr_closed', 'pulls'],
  ['pr_reopened', 'pulls'],
  ['issue_closed', 'issues'],
  ['issue_reopened', 'issues'],
] as const)('asks for the resource behind %s in %s', async (type, folder) => {
  const { asked, client } = clientFor(replies)
  const store = newStore([action(type, { number: 5 })])

  await backfillContext(store, client, undefined, now)

  expect(asked().at(-1)).toBe(`/repos/example/project/${folder}/5`)
})

const lastRequest = (body: unknown): Response =>
  reply(200, exhausted(now + 3_600_000), body)

it.each<{ limit: string; changed?: Routes; limits?: ClientOptions; requests: number }>([
  {
    limit: 'the repository check used the last request',
    changed: { '/repos/example/project': lastRequest(replies['/repos/example/project']) },
    requests: 1,
  },
  {
    limit: 'a resource used the last request',
    changed: { '/repos/example/project/issues/3': lastRequest(described) },
    requests: 2,
  },
  {
    limit: 'the anonymous limit is still active',
    limits: { publicRetryAt: now + 1 },
    requests: 0,
  },
  {
    limit: 'the account limit is still active',
    limits: { retryAt: now + 1 },
    requests: 0,
  },
])('makes no more requests than allowed when $limit', async (row) => {
  const { asked, client } = clientFor({ ...replies, ...row.changed }, row.limits)

  const { exitCode } = await backfillContext(newStore(issues), client, undefined, now)

  expect(asked()).toEqual(Object.keys(replies).slice(0, row.requests))
  expect(exitCode).toBe(2)
})

it('makes every request when both limits end now', async () => {
  const { asked, client } = clientFor(replies, { retryAt: now, publicRetryAt: now })

  const { exitCode } = await backfillContext(newStore(issues), client, undefined, now)

  expect(asked()).toEqual(Object.keys(replies))
  expect(exitCode).toBe(0)
})

it('leaves out of the backfill what happened before its period', async () => {
  const { asked, client } = clientFor(replies)
  const period = { from: '2026-12-01', to: '2026-12-31' }

  await backfillContext(newStore(issues), client, period, now)

  expect(asked()).toEqual([])
})

it.each<[string, TimelineEvent['repository'], string[]]>([
  ['the same number', { id: 42, name: 'example/old' }, []],
  ['another number', { id: 41, name: 'example/project' }, ['/repos/example/project']],
  ['the same name, without a number', { name: 'Example/Project' }, []],
  ['another name, without a number', { name: 'example/other' }, ['/repos/example/other']],
])('checks again only an unknown repository: %s', async (_, repository, expected) => {
  const store = newStore([action('star', {} as TimelineEvent['resource'], repository)])
  store.update({ captures: [observation({})] })
  const { asked, client } = clientFor({})

  await backfillContext(store, client, undefined, now)
  await backfillContext(store, client, undefined, now)

  expect(asked()).toEqual(expected)
})
