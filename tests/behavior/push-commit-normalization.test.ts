import { expect, it } from 'vitest'

import { normalizeEvent } from '../../scripts/timeline/normalize'
import { githubClient } from '../fixtures/github-routes'
import { renan } from '../fixtures/public-activity'
import { commitRecord, pushEvent, sha } from '../fixtures/pushed-commits'
import { pagedJson } from '../fixtures/sync-harness'

const hexSha = (index: number) => index.toString(16).padStart(40, '0')

it.each([
  ['missing before', { head: sha('b') }],
  ['all-zero before', { before: sha('0'), head: sha('b') }],
  ['all-zero head', { before: sha('a'), head: sha('0') }],
  ['identical before and head', { before: sha('a'), head: sha('a') }],
])(
  'reports push-compare-unavailable without calling /compare/ for %s',
  async (_, payload) => {
    const { client, calls } = githubClient({})

    const result = await normalizeEvent(client, pushEvent(payload), 'rest-events', {
      comparePush: true,
    })

    expect(result.events.map((event) => event.type)).toEqual(['push'])
    expect(result.gaps).toEqual(['push-compare-unavailable'])
    expect(calls).toEqual([])
  },
)

it('reports push-compare-unavailable when /compare/ responds 404', async () => {
  const { client } = githubClient({})

  const result = await normalizeEvent(
    client,
    pushEvent({ before: sha('a'), head: sha('b') }),
    'rest-events',
    { comparePush: true },
  )

  expect(result.events.map((event) => event.type)).toEqual(['push'])
  expect(result.gaps).toEqual(['push-compare-unavailable'])
})

it('records diverged, invalid, duplicate, and unattributed comparison commits', async () => {
  const before = sha('a')
  const head = sha('b')
  const { client } = githubClient({
    '/repos/example/project/compare/*': {
      status: 'diverged',
      total_commits: 4,
      commits: [
        commitRecord(head, 'Head work'),
        commitRecord(head, 'Duplicate head'),
        {
          sha: sha('c'),
          commit: { author: { date: '2026-12-20T09:00:00Z' }, message: 'No author' },
        },
        { sha: 'bad-sha', author: renan },
      ],
    },
  })

  const result = await normalizeEvent(
    client,
    pushEvent({ before, head }),
    'rest-events',
    { comparePush: true },
  )

  expect(result.events.map((event) => [event.type, event.subject])).toEqual([
    ['push', 'refs/heads/main'],
    ['commit', 'Head work'],
  ])
  expect(result.gaps).toEqual(
    expect.arrayContaining([
      'push-compare-diverged',
      'push-compare-invalid-commit',
      'push-compare-unattributed',
      'unverified-commit-comparison',
    ]),
  )
})

it('stops at 300 compared commits with capacity-limit instead of unverified-commit-comparison', async () => {
  const before = hexSha(1)
  const head = hexSha(100)
  const compared = (page: number, next?: number) => {
    const commits = Array.from({ length: 100 }, (_, index) =>
      commitRecord(hexSha((page - 1) * 100 + index + 10)),
    )
    const address = `https://api.github.com/repos/example/project/compare/${before}...${head}?per_page=100&page=`
    return pagedJson({ status: 'ahead', total_commits: 350, commits }, address + next)
  }
  const { client, calls } = githubClient({
    '* page=1': compared(1, 2),
    '* page=2': compared(2, 3),
    '* page=3': compared(3, 4),
  })

  const result = await normalizeEvent(
    client,
    pushEvent({ before, head }),
    'rest-events',
    { comparePush: true },
  )

  expect(calls.map(({ page }) => page)).toEqual(['1', '2', '3'])
  expect(result.gaps).toContain('push-compare-capacity-limit')
  expect(result.gaps).not.toContain('unverified-commit-comparison')
  expect(result.events.filter((event) => event.type === 'commit')).toHaveLength(300)
})

it('reports unverified-commit-comparison when seen count mismatches or head is absent', async () => {
  const before = sha('a')
  const head = sha('b')
  const mismatched = githubClient({
    '*': { status: 'ahead', total_commits: 2, commits: [commitRecord(head)] },
  }).client
  const missingHead = githubClient({
    '*': { status: 'ahead', total_commits: 1, commits: [commitRecord(sha('c'))] },
  }).client

  const rMismatch = await normalizeEvent(
    mismatched,
    pushEvent({ before, head }),
    'rest-events',
    { comparePush: true },
  )
  const rMissing = await normalizeEvent(
    missingHead,
    pushEvent({ before, head }),
    'rest-events',
    { comparePush: true },
  )

  expect(rMismatch.gaps).toContain('unverified-commit-comparison')
  expect(rMissing.gaps).toContain('unverified-commit-comparison')
})
