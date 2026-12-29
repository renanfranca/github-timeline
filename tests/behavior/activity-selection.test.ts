import { expect, it } from 'vitest'

import { eventSchema } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'
import { selected, selectionOf } from '../fixtures/selections'

const renan = { id: 6011616, login: 'renanfranca' }
const maintainer = { id: 9, login: 'maintainer' }

it.each([
  [
    'month=2026-11&repo=example%2Fproject&q=TIMELINE&type=pr_opened',
    ['repo:42:pr_opened:7'],
  ],
  ['month=2026-11', ['other-repo', 'repo:42:pr_opened:7']],
  ['month=2026-11&type=star', ['star']],
])('intersects the filters of %s', (query, ids) => {
  const events = [
    opening(),
    opening({
      id: 'other-repo',
      repository: { id: 43, name: 'example/other' },
      url: 'https://github.com/example/other/pull/7',
    }),
    opening({ id: 'star', type: 'star', resource: {}, subject: 'Add timeline' }),
    opening({
      id: 'october',
      timestamp: '2026-11-01T02:59:59Z',
      localDate: '2026-10-31',
    }),
  ]

  expect(selected(events, query).ids).toEqual(ids)
})

it.each(['type=unknown', 'repo=a&repo=b'])('refuses the filters %s', (query) => {
  expect(() => selectionOf(query)).toThrow()
})

it.each([
  ['', ['december', 'november', 'other']],
  ['q=SEED', ['december', 'november']],
  ['repo=EXAMPLE%2FPROJECT', ['december', 'november']],
  ['type=pr_merged&q=seed', ['december']],
  ['type=star', ['star']],
  ['type=fork', ['fork']],
  ['type=all&q=seed', ['december', 'fork', 'november', 'star']],
])('searches the whole history with "%s" without inventing a period', (query, ids) => {
  const events = [
    opening({ id: 'november', subject: 'Seed opening' }),
    opening({
      id: 'december',
      timestamp: '2026-12-01T10:00:00Z',
      localDate: '2026-12-01',
      subject: 'Seed acceptance',
      type: 'pr_merged',
    }),
    opening({ id: 'star', type: 'star', resource: {}, subject: 'Seed starred' }),
    opening({
      id: 'fork',
      type: 'fork',
      resource: { fork: { name: 'renanfranca/project' } },
      subject: 'Seed fork',
    }),
    opening({
      id: 'other',
      subject: 'Other activity',
      repository: { id: 43, name: 'example/other' },
    }),
  ]

  expect(selected(events, query)).toEqual({ address: query, period: undefined, ids })
})

it.each([
  ['month=2026-11&type=pr_merged', ['own-merge', 'accepted', 'other-merge']],
  ['type=pr_merged_by_me', ['own-merge', 'other-merge']],
  ['type=pr_accepted', ['accepted']],
])('tells who merged each pull request with %s', (query, ids) => {
  const events = [
    opening({
      id: 'accepted',
      type: 'pr_merged',
      relationship: 'accepted_pr',
      actor: maintainer,
      author: renan,
    }),
    opening({
      id: 'own-merge',
      type: 'pr_merged',
      author: renan,
      timestamp: '2026-11-30T12:30:00Z',
    }),
    opening({
      id: 'other-merge',
      type: 'pr_merged',
      author: maintainer,
      timestamp: '2026-11-29T12:00:00Z',
      localDate: '2026-11-29',
    }),
    opening({ id: 'opened', author: renan }),
    opening({ id: 'closed', type: 'pr_closed', author: renan }),
  ].map((event) => eventSchema.parse(event))

  expect(selected(events, query)).toMatchObject({ address: query, ids })
})

it('intersects specific activity selectors with civil period, full repository and title substring', () => {
  const accepted = opening({
    id: 'matching',
    type: 'pr_merged',
    relationship: 'accepted_pr',
    actor: maintainer,
    author: renan,
  })
  const older = { timestamp: '2026-10-31T12:00:00Z', localDate: '2026-10-31' }
  const events = [
    accepted,
    { ...accepted, id: 'older', ...older },
    {
      ...accepted,
      id: 'other-repo',
      repository: { name: 'example/project-extra' },
      url: 'https://github.com/example/project-extra/pull/7',
    },
    { ...accepted, id: 'other-title', subject: 'Another fix' },
    opening({ id: 'opened' }),
    opening({ id: 'merged', type: 'pr_merged' }),
  ].map((event) => eventSchema.parse(event))
  const query = 'month=2026-11&type=pr_accepted&repo=EXAMPLE%2FPROJECT&q=TIMELINE'

  expect(selected(events, query)).toMatchObject({ address: query, ids: ['matching'] })
  expect(selected(events, 'type=branch_created').ids).toEqual([])
})
