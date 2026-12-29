import { expect, it } from 'vitest'

import type { Acquisition } from '../../scripts/timeline/acquisition'
import { acquireSearch } from '../../scripts/timeline/synchronize'
import { renan } from '../fixtures/public-activity'
import {
  commitSearch,
  instant,
  limitation,
  oneDay,
  twoDays,
} from '../fixtures/search-window'
import { commitHit, searchBody, syncRouteClient } from '../fixtures/sync-harness'

const repositoryAddress = 'https://api.github.com/repos/example/project'

const sha = 'ab'.repeat(20)

const issueSearch = async (hit: unknown, period = twoDays): Promise<Acquisition> => {
  const { client } = syncRouteClient({ '/search/issues is:issue': searchBody([hit]) })
  return acquireSearch(client, period)
}

it('keeps the first text of a commit that Search returns twice', async () => {
  const again = commitHit(sha, instant, {
    commit: { author: { date: instant }, message: 'Rewritten' },
  })

  const { events } = await commitSearch(() =>
    searchBody([commitHit(sha, instant), again]),
  )

  expect(events.map((event) => event.subject)).toEqual([
    'Commit abababa',
    'Commit abababa',
  ])
})

it('names the stored record of a resolved hit by its action, repository and hash', async () => {
  const { captures } = await commitSearch(() => searchBody([commitHit(sha, instant)]))

  expect(captures.map((capture) => capture.identity)).toEqual([
    `commit:example/project:${sha}`,
  ])
})

it('names the stored record of a resolved hit by its repository, not by its address', async () => {
  const hit = { number: 8, user: renan, title: 'Issue', created_at: instant }

  const { captures } = await issueSearch({ ...hit, repository_url: repositoryAddress })

  expect(captures[0]).toMatchObject({ identity: 'issue_opened:example/project:8' })
})

it.each([
  [{ id: 900, repository_url: repositoryAddress }, repositoryAddress + ':900'],
  [{ repository_url: repositoryAddress }, repositoryAddress + ':8'],
  [{ repository: { full_name: 'example/project' } }, 'example/project:8'],
  [{ repository: 'example/project' }, 'unresolved:8'],
  [{ id: {}, repository_url: 7 }, 'unresolved:unresolved'],
])('names the stored record of the unresolved hit %o', async (fields, name) => {
  const hit = { number: 8, user: renan, title: 'Issue', created_at: 2026, ...fields }

  const { captures, failed } = await issueSearch(hit)

  expect(failed).toBe(true)
  expect(captures[0]).toMatchObject({
    identity: 'issue_opened:' + name,
    day: '2026-12-18',
    dateUnknown: true,
    retryable: true,
    gaps: ['unverified-resource'],
  })
})

it('keeps a hit without a readable owner out of the stored records', async () => {
  const { captures, coverage, failed } = await issueSearch({ number: 8, user: {} })

  expect([captures, failed]).toEqual([[], true])
  expect(coverage.map(({ from, to, reasons }) => [from, to, reasons])).toEqual([
    ['2026-12-18', '2026-12-19', [limitation, 'unverified-resource']],
  ])
})

it('stores but does not publish a hit whose action happened in another period', async () => {
  const detail = {
    number: 8,
    user: renan,
    title: 'Issue',
    created_at: '2026-12-01T00:00:00Z',
  }
  const hit = { number: 8, user: renan, repository_url: repositoryAddress }
  const { client } = syncRouteClient({
    '/repos/example/project/issues/8': detail,
    '/search/issues is:issue': searchBody([hit]),
  })

  const { events, captures, failed } = await acquireSearch(client, oneDay)

  expect([events, failed]).toEqual([[], false])
  expect(captures[0]).toMatchObject({ dateUnknown: true, day: '2026-12-19' })
  expect(captures[0].retryable).toBeUndefined()
  expect(captures[0].events.map((event) => event.id)).toEqual(['repo:42:issue_opened:8'])
})

it.each([[undefined], ['a text']])(
  'stores a commit whose details are %s to resolve it later',
  async (commit) => {
    const repository = { full_name: 'example/project' }
    const hit = { sha, author: renan, repository, commit }

    const { captures, failed } = await commitSearch(() => searchBody([hit]))

    expect(failed).toBe(true)
    expect(captures[0]).toMatchObject({
      identity: `commit:example/project:${sha}`,
      events: [],
      retryable: true,
      dateUnknown: true,
      gaps: ['unverified-resource'],
    })
  },
)
