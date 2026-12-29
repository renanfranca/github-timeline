import { expect, it } from 'vitest'

import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import type { Snapshot } from '../../scripts/timeline/adapters/snapshot-store'
import { backfillContext } from '../../scripts/timeline/context'
import { captureContext } from '../../scripts/timeline/context-capture'
import { repositoryHash } from '../../scripts/timeline/repository-identity'
import type { TimelineEvent } from '../../src/timeline/events'
import { action, observation, project } from '../fixtures/context-activity'
import { publicRepo } from '../fixtures/context-github-fakes'
import { contextStores, renan } from '../fixtures/context-store'

type Reply = { body?: unknown; status?: number; exhausted?: boolean }
type Limits = Pick<
  ConstructorParameters<typeof GitHubRest>[0] & object,
  'retryAt' | 'publicRetryAt'
>

const temporaryStore = contextStores()
const now = Date.parse('2026-12-21T12:00:00Z')
const second = { id: 43, name: 'example/second' }
const issues = [project, second].map((place) =>
  action('issue_opened', { number: 3 }, place),
)
const described = { body: { number: 3, user: renan, body: 'Text' } }
const replies: Record<string, Reply> = {
  '/repos/example/project': { body: publicRepo(42, 'example/project') },
  '/repos/example/project/issues/3': described,
  '/repos/example/second': { body: publicRepo(43, 'example/second') },
  '/repos/example/second/issues/3': described,
}

function clientFor(answers: Record<string, Reply>, limits: Limits = {}) {
  const paths: string[] = []
  const transport: typeof fetch = (input) => {
    const { pathname } = new URL(input as string)
    paths.push(pathname)
    const { body, status = 200, exhausted } = answers[pathname] ?? { status: 404 }
    const reset = String(now / 1000 + 3600)
    const headers = exhausted
      ? { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset }
      : undefined
    return Promise.resolve(new Response(JSON.stringify(body), { status, headers }))
  }
  const sleep = (): Promise<void> => Promise.resolve()
  return {
    paths,
    client: new GitHubRest({ transport, sleep, now: () => now, ...limits }),
  }
}

const newStore = (
  events: TimelineEvent[],
): ReturnType<typeof temporaryStore>['store'] => {
  let minutes = 0
  const { store } = temporaryStore(() => new Date(now + 60_000 * minutes++).toISOString())
  store.update({ events })
  return store
}
const pendingOf = ({ manifest }: Snapshot): unknown =>
  manifest.context?.pendingRepositories

it('checks repositories and their resources in a stable order', async () => {
  const names = ['example/zeta', 'example/Under_score', 'example/undersea']
  const events = names.flatMap((name, index) =>
    [9, 10].map((number) => ({
      ...action('issue_opened', { number }, { name }),
      timestamp: `2026-11-30T1${9 - index}:00:00Z`,
    })),
  )
  const { paths, client } = clientFor(
    Object.fromEntries(
      names.map((name) => ['/repos/' + name, { body: publicRepo(1, name) }]),
    ),
  )

  await backfillContext(newStore(events), client, undefined, now)

  expect(paths).toEqual(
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
  const { paths, client } = clientFor(replies)
  const store = newStore([action(type, { number: 5 })])

  await backfillContext(store, client, undefined, now)

  expect(paths.at(-1)).toBe(`/repos/example/project/${folder}/5`)
})

it.each<[string, Record<string, Reply>, Limits, number]>([
  [
    'the repository check used the last request',
    {
      '/repos/example/project': { ...replies['/repos/example/project'], exhausted: true },
    },
    {},
    1,
  ],
  [
    'a resource used the last request',
    { '/repos/example/project/issues/3': { ...described, exhausted: true } },
    {},
    2,
  ],
  ['the anonymous limit is still active', {}, { publicRetryAt: now + 1 }, 0],
  ['the account limit is still active', {}, { retryAt: now + 1 }, 0],
  ['both limits end now', {}, { retryAt: now, publicRetryAt: now }, 4],
])(
  'makes no more requests than allowed when %s',
  async (_, changed, limits, expected) => {
    const { paths, client } = clientFor({ ...replies, ...changed }, limits)

    const { exitCode } = await backfillContext(newStore(issues), client, undefined, now)

    expect(paths).toEqual(Object.keys(replies).slice(0, expected))
    expect(exitCode).toBe(expected === 4 ? 0 : 2)
  },
)

it('fails the backfill when only a resource stays pending', async () => {
  const failing = { '/repos/example/project/issues/3': { status: 500 } }
  const { client } = clientFor({ ...replies, ...failing })

  const { exitCode, summary } = await backfillContext(
    newStore(issues),
    client,
    undefined,
    now,
  )

  expect([exitCode, summary.pending, summary.repositories.pending]).toEqual([2, 1, 0])
})

it('fails the backfill when only a repository stays pending', async () => {
  const star = action('star', {} as TimelineEvent['resource'])
  const { paths, client } = clientFor({ '/repos/example/project': { status: 500 } })

  const { exitCode, summary } = await backfillContext(
    newStore([star]),
    client,
    undefined,
    now,
  )

  expect([exitCode, summary.pending, summary.repositories.pending]).toEqual([2, 0, 1])
  expect(new Set(paths)).toEqual(new Set(['/repos/example/project']))
})

it('leaves out of the backfill what happened before its period', async () => {
  const { paths, client } = clientFor(replies)
  const period = { from: '2026-12-01', to: '2026-12-31' }

  await backfillContext(newStore(issues), client, period, now)

  expect(paths).toEqual([])
})

it.each<[string, TimelineEvent['repository'], number]>([
  ['the same number', { id: 42, name: 'example/old' }, 0],
  ['another number', { id: 41, name: 'example/project' }, 1],
  ['the same name, without a number', { name: 'Example/Project' }, 0],
  ['another name, without a number', { name: 'example/other' }, 1],
])('checks again only an unknown repository: %s', async (_, repository, expected) => {
  const store = newStore([action('star', {} as TimelineEvent['resource'], repository)])
  store.update({ captures: [observation({})] })
  const { paths, client } = clientFor({})

  await backfillContext(store, client, undefined, now)
  await backfillContext(store, client, undefined, now)

  expect(paths).toEqual(expected ? ['/repos/' + repository.name] : [])
})

it('remembers pending work only when asked and when there is some', async () => {
  const store = newStore(issues)
  const { events } = store.read()
  const capture = async (answers: Record<string, Reply>, recordPending: boolean) => {
    const options = { events, repositories: [project], recordPending, now }
    const { client } = clientFor(answers)
    return (await captureContext(store, store.read(), client, options)).snapshot
  }
  const failing = { '/repos/example/second': { status: 500 } }

  expect(
    (await capture({ ...replies, ...failing }, false)).manifest.context,
  ).toBeUndefined()
  expect(pendingOf(await capture({ ...replies, ...failing }, true))).toEqual([
    repositoryHash(second),
  ])
  expect(pendingOf(await capture(replies, true))).toBeUndefined()
})

it('records nothing about pending work after capturing everything', async () => {
  const store = newStore(issues)
  const { client } = clientFor(replies)
  const options = { events: issues, repositories: [], recordPending: true, now }

  const { snapshot } = await captureContext(store, store.read(), client, options)

  expect(snapshot.manifest.context).toBeUndefined()
})
