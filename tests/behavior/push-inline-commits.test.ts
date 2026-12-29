import { expect, it } from 'vitest'

import { KnownEvents, removalHashes } from '../../scripts/timeline/known-events'
import { normalizeEvent } from '../../scripts/timeline/normalize'
import { githubClient, reply } from '../fixtures/github-routes'
import { repo } from '../fixtures/public-activity'
import { commitRecord, pushEvent, sha } from '../fixtures/pushed-commits'

it('handles inline push commit failures and still emits valid children when the push itself is excluded', async () => {
  const validSha = sha('1')
  const missingSha = sha('2')
  const wrongSha = sha('3')
  const failedSha = sha('4')
  const commitPath = '/repos/example/project/commits/'
  const { client } = githubClient({
    '/repos/example/project': repo,
    [commitPath + validSha]: commitRecord(validSha, 'Kept commit'),
    [commitPath + wrongSha]: commitRecord(sha('9'), 'Mismatch'),
    [commitPath + failedSha]: reply(503),
  })
  const rawPush = pushEvent({
    before: undefined,
    head: undefined,
    commits: [
      { sha: validSha },
      { sha: missingSha },
      { sha: wrongSha },
      { sha: failedSha },
    ],
  })

  const baseline = await normalizeEvent(client, rawPush, 'rest-events')
  expect(baseline.events.map((event) => [event.type, event.subject])).toEqual([
    ['push', 'refs/heads/main'],
    ['commit', 'Kept commit'],
  ])
  expect(baseline.gaps).toEqual(['commit-detail-unavailable'])

  const pushOnly = baseline.events.find((event) => event.type === 'push')!
  const known = new KnownEvents([], removalHashes(pushOnly))
  const suppressed = await normalizeEvent(client, rawPush, 'rest-events', { known })
  expect(suppressed.events.map((event) => [event.type, event.subject])).toEqual([
    ['commit', 'Kept commit'],
  ])
  expect(suppressed.gaps).toEqual(['commit-detail-unavailable'])
})
