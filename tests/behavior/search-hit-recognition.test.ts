import { expect, it } from 'vitest'

import { KnownEvents, removalHashes } from '../../scripts/timeline/known-events'
import { normalizeSearch } from '../../scripts/timeline/normalize'
import { opening } from '../fixtures/activity'
import { maintainer, renan, repo } from '../fixtures/public-activity'
import { routedClient } from '../fixtures/routed-client'

const repositoryAddress = 'https://api.github.com/repos/example/project'

const sha = 'ab'.repeat(20)

const repositoryPath = '/repos/example/project'

const openedHit = {
  number: 7,
  user: renan,
  title: 'Seed improvement',
  created_at: '2026-12-20T12:00:00Z',
  repository_url: repositoryAddress,
  html_url: 'https://github.com/example/project/pull/7',
}

const commitDetail = {
  sha,
  author: renan,
  html_url: 'https://github.com/example/project/commit/' + sha,
  commit: { author: { date: '2026-12-20T09:00:00Z' }, message: 'Detailed work' },
}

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

it('reuses a known merge by someone else without a request', async () => {
  const merge = opening({
    id: 'repo:42:pr_merged:7',
    type: 'pr_merged',
    actor: maintainer,
    author: renan,
    relationship: 'accepted_pr',
    subject: 'Published merge',
  })
  const { client, paths } = routedClient({ [repositoryPath]: repo })
  const hit = {
    ...openedHit,
    pull_request: { merged_at: merge.timestamp, merged_by: maintainer },
  }

  const event = await normalizeSearch(client, hit, 'pr_merged', {
    known: new KnownEvents([merge]),
  })

  expect(event).toMatchObject({ type: 'pr_merged', subject: 'Published merge' })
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
