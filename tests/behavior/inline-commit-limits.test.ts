import { expect, it } from 'vitest'

import { KnownEvents, removalHashes } from '../../scripts/timeline/known-events'
import { normalizeEvent, normalizeSearch } from '../../scripts/timeline/normalize'
import type { NormalizedEvent } from '../../scripts/timeline/normalize'
import type { TimelineEvent } from '../../src/timeline/events'
import { routedClient } from '../fixtures/routed-client'
import { commitHit, pushEvent } from '../fixtures/sync-harness'

const instant = '2026-12-19T12:00:00Z'

const otherSha = 'ab'.repeat(20)

const commitPath = '/repos/example/project/commits/'

const subjects = (result: NormalizedEvent): string[] =>
  result.events.map((event) => event.subject)

async function publishedCommit(sha: string): Promise<TimelineEvent> {
  const event = await normalizeSearch(
    routedClient().client,
    commitHit(sha, instant),
    'commit',
  )
  return event!
}

it.each([
  ['its author', { author: undefined }],
  ['the number of its author', { author: { login: 'renanfranca' } }],
  ['its record', { commit: undefined }],
])('completes an inline commit that lacks %s from the detail', async (_, missing) => {
  const { client, paths } = routedClient({
    [commitPath + otherSha]: commitHit(otherSha, instant),
  })
  const inline = commitHit(otherSha, instant, missing)

  const result = await normalizeEvent(
    client,
    pushEvent('500', instant, { commits: [inline] }),
    'rest-events',
  )

  expect(subjects(result)).toEqual(['refs/heads/main', 'Commit abababa'])
  expect(result.gaps).toEqual([])
  expect(paths).toEqual([commitPath + otherSha])
})

it('omits a removed inline commit without asking for it', async () => {
  const known = new KnownEvents([], removalHashes(await publishedCommit(otherSha)))
  const { client, paths } = routedClient()

  const result = await normalizeEvent(
    client,
    pushEvent('500', instant, { commits: [{ sha: otherSha }] }),
    'rest-events',
    { known },
  )

  expect(subjects(result)).toEqual(['refs/heads/main'])
  expect(paths).toEqual([])
})

it('records the source of an inline commit that is already published', async () => {
  const known = new KnownEvents([await publishedCommit(otherSha)])
  const { client, paths } = routedClient()

  const result = await normalizeEvent(
    client,
    pushEvent('500', instant, { commits: [{ sha: otherSha.toUpperCase() }] }),
    'gharchive',
    { known },
  )

  expect(result.events[1].sourceRefs).toEqual([
    { source: 'gharchive', id: 'commit:' + otherSha.toUpperCase() },
    { source: 'rest-search', id: 'commit:' + otherSha },
  ])
  expect(paths).toEqual([])
})

it.each([['x' + otherSha], ['c'.repeat(64) + 'x']])(
  'never asks GitHub for the malformed hash %s',
  async (sha) => {
    const { client, paths } = routedClient()

    const result = await normalizeEvent(
      client,
      pushEvent('500', instant, { commits: [{ sha }] }),
      'rest-events',
    )

    expect(subjects(result)).toEqual(['refs/heads/main'])
    expect(paths).toEqual([])
  },
)
