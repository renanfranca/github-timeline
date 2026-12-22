import { describe, expect, it } from 'vitest'
import { localDate, localTime, parsePeriod, utcBounds, movePeriod, periodMonths } from '../../src/timeline/calendar'
import { parseSelection, filterEvents, selectionParams } from '../../src/timeline/filters'
import { eventSchema } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'

describe('local activity calendar', () => {
  it('assigns UTC instants to the correct civil date at month and historic DST boundaries', () => {
    const instants = [
      '2026-11-01T02:59:59Z', '2026-11-01T03:00:00Z',
      '2026-12-01T02:59:59Z', '2026-12-01T03:00:00Z',
      '2018-11-04T02:59:59Z', '2018-11-04T03:00:00Z',
      '2019-02-17T01:59:59Z', '2019-02-17T02:00:00Z',
    ]
    expect(instants.map(localDate)).toEqual(['2026-10-31', '2026-11-01', '2026-11-30', '2026-12-01', '2018-11-03', '2018-11-04', '2019-02-16', '2019-02-16'])
    expect(instants.slice(4).map(localTime)).toEqual(['23:59:59', '01:00:00', '23:59:59', '23:00:00'])
  })
})

it('selects only real inclusive civil intervals and moves by their calendar length', () => {
  const period = parsePeriod(new URLSearchParams('from=2026-11-28&to=2026-12-02'), '2026-10')
  expect(utcBounds(period)).toEqual({ start: '2026-11-28T03:00:00Z', end: '2026-12-03T03:00:00Z' })
  expect(periodMonths(period)).toEqual(['2026-12', '2026-11'])
  expect(movePeriod(period, -1)).toMatchObject({ from: '2026-11-23', to: '2026-11-27' })
  expect(utcBounds(parsePeriod(new URLSearchParams('month=2026-11'), '2026-10'))).toEqual({
    start: '2026-11-01T03:00:00Z', end: '2026-12-01T03:00:00Z',
  })
  for (const query of ['date=2026-02-30', 'month=2026-11&year=2026', 'from=2026-11-30&to=2026-11-01', 'date=2026-11-01&date=2026-11-02', 'from=2026-11-01']) {
    expect(() => parsePeriod(new URLSearchParams(query), '2026-10')).toThrow()
  }
})


it('intersects period, repository, title and action filters without hiding explicitly requested stars', () => {
  const events = [
    opening(),
    opening({ id: 'other-repo', repository: { id: 43, name: 'example/other' }, url: 'https://github.com/example/other/pull/7' }),
    opening({ id: 'star', type: 'star', resource: {}, subject: 'Add timeline' }),
    opening({ id: 'october', timestamp: '2026-11-01T02:59:59Z', localDate: '2026-10-31' }),
  ]
  expect(filterEvents(events, parseSelection(new URLSearchParams('month=2026-11&repo=example%2Fproject&q=TIMELINE&type=pr_opened'))).map(event => event.id)).toEqual(['repo:42:pr_opened:7'])
  expect(filterEvents(events, parseSelection(new URLSearchParams('month=2026-11'))).map(event => event.id)).toEqual(['other-repo', 'repo:42:pr_opened:7'])
  expect(filterEvents(events, parseSelection(new URLSearchParams('month=2026-11&type=star'))).map(event => event.id)).toEqual(['star'])
  expect(() => parseSelection(new URLSearchParams('type=unknown'))).toThrow()
  expect(() => parseSelection(new URLSearchParams('repo=a&repo=b'))).toThrow()
})

it('makes yesterday eligible only from 08:00 in São Paulo, including leap days', async () => {
  const { eligibleDay } = await import('../../src/timeline/calendar')
  expect(eligibleDay('2026-12-20T10:59:59Z')).toBe('2026-12-18')
  expect(eligibleDay('2026-12-20T11:00:00Z')).toBe('2026-12-19')
  expect(eligibleDay('2024-03-01T11:00:00Z')).toBe('2024-02-29')
  expect(eligibleDay('2018-11-05T10:00:00Z')).toBe('2018-11-04')
})

it('searches contributions across the published history without inventing a calendar parameter', () => {
  const events = [
    opening({ id: 'november', subject: 'Seed opening' }),
    opening({ id: 'december', timestamp: '2026-12-01T10:00:00Z', localDate: '2026-12-01', subject: 'Seed acceptance', type: 'pr_merged' }),
    opening({ id: 'star', type: 'star', resource: {}, subject: 'Seed starred' }),
    opening({ id: 'fork', type: 'fork', resource: { fork: { name: 'renanfranca/project' } }, subject: 'Seed fork' }),
    opening({ id: 'other', subject: 'Other activity', repository: { id: 43, name: 'example/other' } }),
  ]

  for (const [query, ids] of [
    ['', ['december', 'november', 'other']],
    ['q=SEED', ['december', 'november']],
    ['repo=EXAMPLE%2FPROJECT', ['december', 'november']],
    ['type=pr_merged&q=seed', ['december']],
    ['type=star', ['star']],
    ['type=fork', ['fork']],
    ['type=all&q=seed', ['december', 'fork', 'november', 'star']],
  ] as const) {
    const selection = parseSelection(new URLSearchParams(query))

    expect(selection.period).toBeUndefined()
    expect(selectionParams(selection).toString()).toBe(query)
    expect(filterEvents(events, selection).map(event => event.id)).toEqual(ids)
  }
})

it('distinguishes PRs merged by Renan from PRs accepted by another maintainer while preserving aggregate links', () => {
  const renan = { id: 6011616, login: 'renanfranca' }
  const maintainer = { id: 9, login: 'maintainer' }
  const events = [
    opening({ id: 'accepted', type: 'pr_merged', relationship: 'accepted_pr', actor: maintainer, author: renan }),
    opening({ id: 'own-merge', type: 'pr_merged', author: renan, timestamp: '2026-11-30T12:30:00Z' }),
    opening({ id: 'other-merge', type: 'pr_merged', author: maintainer, timestamp: '2026-11-29T12:00:00Z', localDate: '2026-11-29' }),
    opening({ id: 'opened', author: renan }),
    opening({ id: 'closed', type: 'pr_closed', author: renan }),
  ].map(event => eventSchema.parse(event))

  for (const [query, ids] of [
    ['month=2026-11&type=pr_merged', ['own-merge', 'accepted', 'other-merge']],
    ['type=pr_merged_by_me', ['own-merge', 'other-merge']],
    ['type=pr_accepted', ['accepted']],
  ] as const) {
    const selection = parseSelection(new URLSearchParams(query))
    expect(selectionParams(selection).toString()).toBe(query)
    expect(filterEvents(events, selection).map(event => event.id)).toEqual(ids)
  }
})

it('selects creation and deletion of each reference kind independently', () => {
  const events = [
    opening({ id: 'repo-created', type: 'ref_created', resource: { kind: 'repository' } }),
    opening({ id: 'repo-deleted', type: 'ref_deleted', resource: { kind: 'repository' } }),
    opening({ id: 'branch-created', type: 'ref_created', resource: { kind: 'branch', ref: 'feature' } }),
    opening({ id: 'branch-deleted', type: 'ref_deleted', resource: { kind: 'branch', ref: 'feature' } }),
    opening({ id: 'tag-created', type: 'ref_created', resource: { kind: 'tag', ref: 'v1' } }),
    opening({ id: 'tag-deleted', type: 'ref_deleted', resource: { kind: 'tag', ref: 'v1' } }),
    opening({ id: 'push', type: 'push', resource: { ref: 'feature' } }),
  ].map(event => eventSchema.parse(event))

  for (const [value, ids] of [
    ['ref_created', ['branch-created', 'repo-created', 'tag-created']],
    ['ref_deleted', ['branch-deleted', 'repo-deleted', 'tag-deleted']],
    ['repository_created', ['repo-created']], ['repository_deleted', ['repo-deleted']],
    ['branch_created', ['branch-created']], ['branch_deleted', ['branch-deleted']],
    ['tag_created', ['tag-created']], ['tag_deleted', ['tag-deleted']],
  ] as const) {
    const query = 'type=' + value
    const selection = parseSelection(new URLSearchParams(query))
    expect(selectionParams(selection).toString()).toBe(query)
    expect(filterEvents(events, selection).map(event => event.id)).toEqual(ids)
  }
})

it('selects submitted review outcomes separately from review and conversation comments', () => {
  const events = [
    opening({ id: 'approved', type: 'review', resource: { number: 7, id: 1, outcome: 'APPROVED' } }),
    opening({ id: 'changes', type: 'review', resource: { number: 7, id: 2, outcome: 'CHANGES_REQUESTED' } }),
    opening({ id: 'commented', type: 'review', resource: { number: 7, id: 3, outcome: 'COMMENTED' } }),
    opening({ id: 'dismissed', type: 'review', resource: { number: 7, id: 4, outcome: 'DISMISSED' } }),
    opening({ id: 'missing', type: 'review', resource: { number: 7, id: 5 } }),
    opening({ id: 'unknown', type: 'review', resource: { number: 7, id: 6, outcome: 'OTHER' } }),
    opening({ id: 'review-comment', type: 'review_comment', resource: { number: 7, id: 7 } }),
    opening({ id: 'conversation', type: 'issue_comment', resource: { number: 7, id: 8 } }),
  ].map(event => eventSchema.parse(event))

  for (const [value, ids] of [
    ['review', ['approved', 'changes', 'commented', 'dismissed', 'missing', 'unknown']],
    ['review_approved', ['approved']], ['review_changes_requested', ['changes']],
    ['review_commented', ['commented']], ['review_dismissed', ['dismissed']],
    ['review_comment', ['review-comment']], ['issue_comment', ['conversation']],
  ] as const) {
    const query = 'type=' + value
    const selection = parseSelection(new URLSearchParams(query))
    expect(selectionParams(selection).toString()).toBe(query)
    expect(filterEvents(events, selection).map(event => event.id)).toEqual(ids)
  }
})

it('keeps every canonical selector, all actions and default contributions available', () => {
  const events = [
    opening({ id: '01', type: 'pr_opened' }),
    opening({ id: '02', type: 'pr_merged' }),
    opening({ id: '03', type: 'pr_closed' }),
    opening({ id: '04', type: 'pr_reopened' }),
    opening({ id: '05', type: 'review', resource: { number: 7, id: 1 } }),
    opening({ id: '06', type: 'review_comment', resource: { number: 7, id: 2 } }),
    opening({ id: '07', type: 'issue_opened' }),
    opening({ id: '08', type: 'issue_closed' }),
    opening({ id: '09', type: 'issue_reopened' }),
    opening({ id: '10', type: 'issue_comment', resource: { number: 7, id: 3 } }),
    opening({ id: '11', type: 'commit', resource: { sha: 'a'.repeat(40) } }),
    opening({ id: '12', type: 'push', resource: { ref: 'main' } }),
    opening({ id: '13', type: 'release', resource: { id: 4 } }),
    opening({ id: '14', type: 'ref_created', resource: { kind: 'branch', ref: 'feature' } }),
    opening({ id: '15', type: 'ref_deleted', resource: { kind: 'tag', ref: 'v1' } }),
    opening({ id: '16', type: 'star', resource: {} }),
    opening({ id: '17', type: 'fork', resource: { fork: { name: 'renanfranca/project' } } }),
  ].map(event => eventSchema.parse(event))

  for (const [query, ids] of [
    ['type=pr_opened', ['01']], ['type=pr_merged', ['02']], ['type=pr_closed', ['03']],
    ['type=pr_reopened', ['04']], ['type=review', ['05']], ['type=review_comment', ['06']],
    ['type=issue_opened', ['07']], ['type=issue_closed', ['08']], ['type=issue_reopened', ['09']],
    ['type=issue_comment', ['10']], ['type=commit', ['11']], ['type=push', ['12']],
    ['type=release', ['13']], ['type=ref_created', ['14']], ['type=ref_deleted', ['15']],
    ['type=star', ['16']], ['type=fork', ['17']],
    ['', ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15']],
    ['type=all', ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '17']],
  ] as const) {
    const selection = parseSelection(new URLSearchParams(query))
    expect(selectionParams(selection).toString()).toBe(query)
    expect(filterEvents(events, selection).map(event => event.id)).toEqual(ids)
  }
})

it('intersects specific activity selectors with civil period, full repository and title substring', () => {
  const accepted = opening({
    id: 'matching', type: 'pr_merged', relationship: 'accepted_pr',
    actor: { id: 9, login: 'maintainer' }, author: { id: 6011616, login: 'renanfranca' },
  })
  const events = [
    accepted,
    { ...accepted, id: 'older', timestamp: '2026-10-31T12:00:00Z', localDate: '2026-10-31' },
    { ...accepted, id: 'other-repo', repository: { name: 'example/project-extra' }, url: 'https://github.com/example/project-extra/pull/7' },
    { ...accepted, id: 'other-title', subject: 'Another fix' },
    opening({ id: 'opened' }),
    opening({ id: 'merged', type: 'pr_merged' }),
  ].map(event => eventSchema.parse(event))
  const query = 'month=2026-11&type=pr_accepted&repo=EXAMPLE%2FPROJECT&q=TIMELINE'
  const selection = parseSelection(new URLSearchParams(query))

  expect(selectionParams(selection).toString()).toBe(query)
  expect(filterEvents(events, selection).map(event => event.id)).toEqual(['matching'])
  expect(filterEvents(events, parseSelection(new URLSearchParams('type=branch_created')))).toEqual([])
})

it('rejects conflicting or malformed explicit periods and repeated or oversized filters', () => {
  for (const query of [
    'month=2026-11&year=2026', 'month=2026-11&month=2026-12', 'date=2026-02-30',
    'from=2026-11-01', 'from=2026-12-01&to=2026-11-01',
    'type=unknown', 'type=', 'type=pr_approved', 'type=constructor', 'q=a&q=b', 'type=all&type=star',
    'type=pr_accepted&type=pr_accepted',
    'repo=' + 'a'.repeat(251), 'q=' + 'a'.repeat(1001),
  ]) {
    expect(() => parseSelection(new URLSearchParams(query))).toThrow()
  }
})

it('keeps explicit civil day, month, year and interval selection boundaries inclusive', () => {
  const events = [
    opening({ id: 'later', timestamp: '2027-01-01T03:00:00Z', localDate: '2027-01-01' }),
    opening({ id: 'december', timestamp: '2026-12-01T03:00:00Z', localDate: '2026-12-01' }),
    opening({ id: 'november', timestamp: '2026-12-01T02:59:59Z', localDate: '2026-11-30' }),
    opening({ id: 'older', timestamp: '2026-11-28T02:59:59Z', localDate: '2026-11-27' }),
  ]
  for (const [query, ids] of [
    ['date=2026-11-30', ['november']],
    ['month=2026-11', ['november', 'older']],
    ['year=2026', ['december', 'november', 'older']],
    ['from=2026-11-28&to=2026-12-02', ['december', 'november']],
  ] as const) {
    const selection = parseSelection(new URLSearchParams(query))
    expect(selectionParams(selection).toString()).toBe(query)
    expect(filterEvents(events, selection).map(event => event.id)).toEqual(ids)
  }
})
