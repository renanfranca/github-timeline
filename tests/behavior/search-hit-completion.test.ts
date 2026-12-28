import { expect, it } from 'vitest'
import { z } from 'zod'

import { KnownEvents, removalHashes } from '../../scripts/timeline/known-events'
import { normalizeSearch } from '../../scripts/timeline/normalize'
import { opening } from '../fixtures/activity'
import { maintainer, renan, repo } from '../fixtures/public-activity'
import { routedClient } from '../fixtures/routed-client'

const repositoryAddress = 'https://api.github.com/repos/example/project'
const sha = 'ab'.repeat(20)
const repositoryPath = '/repos/example/project'
const commitPath = '/repos/example/project/commits/' + sha

const openedHit = {
  number: 7,
  user: renan,
  title: 'Seed improvement',
  created_at: '2026-12-20T12:00:00Z',
  repository_url: repositoryAddress,
  html_url: 'https://github.com/example/project/pull/7',
}
const mergedHit = {
  ...openedHit,
  pull_request: { merged_at: '2026-12-20T13:00:00Z', merged_by: maintainer },
}
const commitDetail = {
  sha,
  author: renan,
  html_url: 'https://github.com/example/project/commit/' + sha,
  commit: { author: { date: '2026-12-20T09:00:00Z' }, message: 'Detailed work' },
}

it('publishes a complete opening without asking for its detail', async () => {
  const { client, paths } = routedClient({ [repositoryPath]: repo })

  const event = await normalizeSearch(client, openedHit, 'pr_opened')

  expect(event).toMatchObject({
    id: 'repo:42:pr_opened:7',
    actor: renan,
    timestamp: '2026-12-20T12:00:00Z',
    relationship: 'actor',
    url: 'https://github.com/example/project/pull/7',
    sourceRefs: [{ source: 'rest-search', id: 'pr_opened:7' }],
  })
  expect(paths).toEqual([repositoryPath])
})

it('publishes a complete merge without asking for its detail', async () => {
  const { client, paths } = routedClient({ [repositoryPath]: repo })

  const event = await normalizeSearch(client, mergedHit, 'pr_merged')

  expect(event).toMatchObject({
    id: 'repo:42:pr_merged:7',
    actor: maintainer,
    author: renan,
    timestamp: '2026-12-20T13:00:00Z',
    relationship: 'accepted_pr',
  })
  expect(paths).toEqual([repositoryPath])
})

it('treats a merge by the maintainer of the timeline as their own action', async () => {
  const { client } = routedClient({ [repositoryPath]: repo })
  const pullRequest = { merged_at: '2026-12-20T13:00:00Z', merged_by: renan }

  const event = await normalizeSearch(
    client,
    { ...openedHit, pull_request: pullRequest },
    'pr_merged',
  )

  expect(event).toMatchObject({ actor: renan, author: renan, relationship: 'actor' })
})

it.each([
  ['author', { user: undefined }],
  ['title', { title: undefined }],
  ['creation time', { created_at: undefined }],
])('completes an opening that lacks its %s from the detail', async (_, missing) => {
  const { client, paths } = routedClient({
    [repositoryPath]: repo,
    '/repos/example/project/pulls/7': { ...openedHit, pull_request: {} },
  })

  const event = await normalizeSearch(client, { ...openedHit, ...missing }, 'pr_opened')

  expect(event).toMatchObject({
    actor: renan,
    subject: 'Seed improvement',
    timestamp: '2026-12-20T12:00:00Z',
  })
  expect(paths).toEqual([repositoryPath, '/repos/example/project/pulls/7'])
})

it.each([
  ['issue_opened' as const, '/repos/example/project/issues/7', 'Issue #7'],
  ['pr_opened' as const, '/repos/example/project/pulls/7', 'PR #7'],
])('names an untitled %s by its number', async (action, detailPath, subject) => {
  const { client, paths } = routedClient({ [repositoryPath]: repo })

  const event = await normalizeSearch(client, { ...openedHit, title: undefined }, action)

  expect(event?.subject).toBe(subject)
  expect(paths).toEqual([repositoryPath, detailPath])
})

it.each([
  ['author', { author: undefined }],
  ['commit record', { commit: undefined }],
  ['commit date', { commit: { author: {}, message: 'Undated work' } }],
])('completes a commit that lacks its %s from the detail', async (_, missing) => {
  const { client, paths } = routedClient({ [commitPath]: commitDetail })
  const hit = { ...commitDetail, repository: repo, ...missing }

  const event = await normalizeSearch(client, hit, 'commit')

  expect(event).toMatchObject({ type: 'commit', subject: 'Detailed work' })
  expect(paths).toEqual([commitPath])
})

it('publishes a complete commit without any request', async () => {
  const { client, paths } = routedClient()
  const hit = { ...commitDetail, repository: repo }

  const event = await normalizeSearch(client, hit, 'commit')

  expect(event).toMatchObject({ type: 'commit', subject: 'Detailed work' })
  expect(paths).toEqual([])
})

it('recognizes a removed commit in any letter case before any request', async () => {
  const published = routedClient()
  const hit = { ...commitDetail, repository: repo }
  const commit = await normalizeSearch(published.client, hit, 'commit')
  const { client, paths } = routedClient({ [repositoryPath]: repo })
  const known = new KnownEvents([], removalHashes(commit!))
  const unnumbered = {
    ...hit,
    sha: sha.toUpperCase(),
    repository: { full_name: 'example/project' },
  }

  const event = await normalizeSearch(client, unnumbered, 'commit', { known })

  expect(event).toBeUndefined()
  expect(paths).toEqual([])
})

it('reuses a known action without a request when its name had two repositories', async () => {
  const accepted = opening()
  const namesake = opening({
    id: 'repo:43:pr_opened:9',
    repository: { id: 43, name: 'example/project' },
    resource: { number: 9 },
    sourceRefs: [{ source: 'rest-search', id: 'pr:9:opened' }],
  })
  const { client, paths } = routedClient({ [repositoryPath]: repo })
  const known = new KnownEvents([accepted, namesake])
  const hit = { ...openedHit, created_at: accepted.timestamp }

  const event = await normalizeSearch(client, hit, 'pr_opened', { known })

  expect(event).toMatchObject({ type: 'pr_opened', subject: accepted.subject })
  expect(paths).toEqual([])
})

it('recognizes an action removed under its official identity after verifying it', async () => {
  const { client, paths } = routedClient({
    [repositoryPath]: {
      ...repo,
      full_name: 'example/renamed',
      html_url: 'https://github.com/example/renamed',
    },
  })
  const renamed = opening({
    repository: { id: 42, name: 'example/renamed' },
    url: 'https://github.com/example/renamed/pull/7',
  })
  const known = new KnownEvents([], removalHashes(renamed))

  const event = await normalizeSearch(client, openedHit, 'pr_opened', { known })

  expect(event).toBeUndefined()
  expect(paths).toEqual([repositoryPath])
})

it('refuses a creation time that is not text', async () => {
  const { client } = routedClient({ [repositoryPath]: repo })

  await expect(
    normalizeSearch(client, { ...openedHit, created_at: 2026 }, 'pr_opened'),
  ).rejects.toThrow(z.ZodError)
})

it('refuses a work item written by someone else', async () => {
  const { client } = routedClient({ [repositoryPath]: repo })

  await expect(
    normalizeSearch(client, { ...openedHit, user: maintainer }, 'pr_opened'),
  ).rejects.toThrow('Public resource unavailable or ineligible')
})
