import { expect, it } from 'vitest'

import { KnownEvents, logicalHash } from '../../scripts/timeline/known-events'
import { normalizeEvent } from '../../scripts/timeline/normalize'
import { completeRecords, feedRecord, recordedAt } from '../fixtures/feed-records'
import { profile, renan } from '../fixtures/public-activity'
import { published, replayed, withPayload } from '../fixtures/published-feed'
import { routedClient } from '../fixtures/routed-client'

it('does not reuse a merge whose author differs', async () => {
  const known = new KnownEvents([
    { ...(await published('pr_merged')), author: { id: 100, login: 'someone' } },
  ])

  const { events } = await replayed(completeRecords.pr_merged, known)

  expect(events.map((event) => event.subject)).toEqual(['Pull title'])
})

it('names a renamed repository as the published event does', async () => {
  const renamed = {
    ...(await published('push')),
    repository: { id: 42, name: 'example/renamed' },
  }
  const sha = 'ab'.repeat(20)
  const known = new KnownEvents([renamed])

  const { paths } = await replayed(withPayload('push', { commits: [{ sha }] }), known)

  expect(paths).toEqual(['/repos/example/renamed/commits/' + sha])
})

it('omits an event that was removed under the published repository name', async () => {
  const event = {
    ...(await published('pr_opened')),
    id: 'repo:example/renamed:pr_opened:7',
    repository: { name: 'example/renamed' },
  }
  const known = new KnownEvents([event], [logicalHash(event.id)])
  const record = { ...completeRecords.pr_opened, repo: { name: 'example/project' } }

  const { events, paths } = await replayed(record, known)

  expect([events, paths]).toEqual([[], []])
})

it('ignores unreadable fields that the closing of an issue does not need', async () => {
  const issue = { number: 8, id: null, title: 'Issue title', created_at: 'long ago' }

  const { events } = await replayed(
    feedRecord('IssuesEvent', { action: 'closed', issue }),
    new KnownEvents(),
  )

  expect(events[0]).toMatchObject({ type: 'issue_closed', timestamp: recordedAt })
})

it('asks how a pull request was closed before reusing a published closing', async () => {
  const known = new KnownEvents([await published('pr_closed')])
  const unclear = withPayload('pr_closed', { pull_request: { number: 7, title: 'T' } })

  const { gaps, paths } = await replayed(unclear, known)

  expect(gaps).toEqual(['unverified-pr-transition'])
  expect(paths).toEqual(['/repos/example/project/pulls/7'])
})

it('reports an unsupported action even when its record was removed', async () => {
  const known = new KnownEvents([], [logicalHash('event:800')])

  const { gaps } = await replayed(withPayload('star', { action: 'ended' }), known)

  expect(gaps).toEqual(['unsupported-event'])
})

it.each([[{ id: null }], [{}]])('looks up an archived actor with %o', async (id) => {
  const { client, paths } = routedClient({ '/users/renanfranca': profile })
  const record = { ...completeRecords.star, actor: { ...id, login: 'RenanFranca' } }

  const { events } = await normalizeEvent(client, record, 'gharchive')

  expect(events[0].actor).toEqual(renan)
  expect(paths).toEqual(['/users/renanfranca'])
})
