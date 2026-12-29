import { expect, it } from 'vitest'

import { KnownEvents, removalHashes } from '../../scripts/timeline/known-events'
import { normalizeSearch, safeSubject } from '../../scripts/timeline/normalize'
import { opening } from '../fixtures/activity'
import { githubClient, type Routes } from '../fixtures/github-routes'
import { renan, repo } from '../fixtures/public-activity'

const repository = '/repos/example/project'
const refused = 'Public resource'
const sha = 'a'.repeat(40)
const commitHit = { sha, repository: { id: 42, full_name: 'example/project' } }
const commitRecord = {
  sha,
  author: renan,
  html_url: 'https://github.com/example/project/commit/' + sha,
  commit: {
    author: { date: '2026-12-20T09:00:00Z' },
    message: 'First line\nSecond line',
  },
}
const issueHit = {
  number: 8,
  repository_url: 'https://api.github.com' + repository,
  created_at: '2026-12-20T12:00:00Z',
}
const clientOf = (routes: Routes) => githubClient(routes).client

it('completes a commit with its detail', async () => {
  const client = clientOf({
    [repository]: repo,
    [repository + '/commits/' + sha]: commitRecord,
  })

  expect(await normalizeSearch(client, commitHit, 'commit')).toMatchObject({
    type: 'commit',
    subject: 'First line',
    resource: { sha },
  })
})

it('refuses a commit without a valid hash', async () => {
  const client = clientOf({ [repository]: repo })
  const hit = { ...commitHit, sha: 'invalid' }

  await expect(normalizeSearch(client, hit, 'commit')).rejects.toThrow(refused)
})

it('refuses the detail of another commit', async () => {
  const client = clientOf({
    [repository + '/commits/' + sha]: { ...commitRecord, sha: 'b'.repeat(40) },
  })

  await expect(normalizeSearch(client, commitHit, 'commit')).rejects.toThrow(refused)
})

it.each([
  ['a pull request', { number: 8, user: renan, title: 'PR', pull_request: {} }],
  ['another issue', { number: 99, user: renan, title: 'Wrong' }],
])('refuses an issue whose detail is %s', async (_, record) => {
  const client = clientOf({ [repository + '/issues/8']: record })

  await expect(normalizeSearch(client, issueHit, 'issue_opened')).rejects.toThrow(refused)
})

it.each([
  ['a long title at 1,000 characters', '  ' + 'x'.repeat(1200) + '  ', 'x'.repeat(1000)],
  ['a blank title by the number', '   ', 'Issue #8'],
  ['an oversized title by the number', 'a'.repeat(1_000_001), 'Issue #8'],
])('publishes %s', async (_, title, subject) => {
  const hit = { ...issueHit, user: renan, title }

  const event = await normalizeSearch(
    clientOf({ [repository]: repo }),
    hit,
    'issue_opened',
  )

  expect(event?.subject).toBe(subject)
})

it.each([
  ['an empty', ''],
  ['an oversized', 'a'.repeat(1_000_001)],
])('refuses %s subject', (_, subject) => {
  expect(() => safeSubject(subject)).toThrow(refused)
})

const accepted = opening()
const openingHit = {
  number: 7,
  user: renan,
  created_at: accepted.timestamp,
  repository_url: 'https://api.github.com' + repository,
}

it('reuses the text of a known action without asking for its detail', async () => {
  const known = new KnownEvents([accepted])

  const event = await normalizeSearch(clientOf({}), openingHit, 'pr_opened', { known })

  expect(event).toMatchObject({
    id: 'repo:example/project:pr_opened:7',
    subject: accepted.subject,
    sourceRefs: [{ source: 'rest-search', id: 'pr_opened:7' }],
  })
})

it('omits a removed action without asking for its detail', async () => {
  const known = new KnownEvents([], removalHashes(accepted))

  expect(
    await normalizeSearch(clientOf({}), openingHit, 'pr_opened', { known }),
  ).toBeUndefined()
})
