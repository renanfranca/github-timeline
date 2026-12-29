import { expect, it } from 'vitest'
import { z } from 'zod'

import { normalizeEvent } from '../../scripts/timeline/normalize'
import {
  completeRecords,
  feedRecord,
  address,
  normalizedWith,
  pullRecord,
} from '../fixtures/feed-records'
import { maintainer, renan } from '../fixtures/public-activity'
import { routedClient } from '../fixtures/routed-client'

const refused = 'Public resource unavailable or ineligible'

it.each([
  ['a pull request opened', pullRecord('opened', { title: 'T', user: maintainer }, 7)],
  [
    'a pull request renumbered',
    pullRecord('closed', { number: 9, title: 'T', user: renan, merged: false }, 7),
  ],
  [
    'an issue opened',
    feedRecord('IssuesEvent', {
      action: 'opened',
      issue: { number: 8, title: 'T', user: maintainer },
    }),
  ],
  [
    'a comment written',
    feedRecord('IssueCommentEvent', {
      action: 'created',
      issue: { number: 8, title: 'T' },
      comment: { id: 24, user: maintainer, html_url: address + '/issues/8' },
    }),
  ],
])('refuses %s by someone else', async (_, record) => {
  await expect(normalizedWith(record)).rejects.toThrow(refused)
})

it.each([
  [{ id: 25, name: 'Version 1' }, 'Version 1'],
  [{ id: 25, tag_name: 'v1' }, 'v1'],
])('names the release %o without a request', async (release, subject) => {
  const { events, paths } = await normalizedWith(feedRecord('ReleaseEvent', { release }))

  expect(events[0].subject).toBe(subject)
  expect(paths).toEqual([])
})

it.each([
  ['an archived actor of another name', { login: 'someone' }, 'gharchive' as const],
  ['an archived actor without a name', { login: 7 }, 'gharchive' as const],
  ['an unnumbered actor of the feed', { login: 'renanfranca' }, 'rest-events' as const],
])('refuses %s without looking it up', async (_, actor, source) => {
  const { client, paths } = routedClient()
  const record = { ...completeRecords.star, actor }

  await expect(normalizeEvent(client, record, source)).rejects.toThrow(z.ZodError)

  expect(paths).toEqual([])
})
