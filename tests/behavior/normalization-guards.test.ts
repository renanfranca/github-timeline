import { expect, it } from 'vitest'

import { normalizeEvent } from '../../scripts/timeline/normalize'
import { githubClient, reply, type Routes } from '../fixtures/github-routes'
import { maintainer, pr, renan } from '../fixtures/public-activity'

const repository = '/repos/example/project'
const refused = 'Public resource'

const event = (type: string, payload: Record<string, unknown>) => ({
  id: '600',
  type,
  actor: renan,
  repo: { id: 42, name: 'example/project' },
  created_at: '2026-12-20T12:00:00Z',
  payload,
})
const normalized = (record: object, routes: Routes = {}) =>
  normalizeEvent(githubClient(routes).client, record, 'rest-events')

it.each([
  ['PullRequestEvent', { action: 'labeled', number: 7, pull_request: { ...pr } }],
  ['IssuesEvent', { action: 'labeled', issue: { number: 8, title: 'Issue' } }],
  [
    'PullRequestReviewEvent',
    { action: 'edited', pull_request: { number: 7 }, review: { id: 22 } },
  ],
  ['IssueCommentEvent', { action: 'edited', issue: { number: 8 }, comment: { id: 24 } }],
  ['CreateEvent', { ref_type: 'unknown', ref: 'x' }],
])('reports an unsupported action of %s', async (type, payload) => {
  expect(await normalized(event(type, payload))).toEqual({
    events: [],
    gaps: ['unsupported-action'],
  })
})

it('reports a star that was taken back as an unsupported event', async () => {
  expect(await normalized(event('WatchEvent', { action: 'unstarted' }))).toEqual({
    events: [],
    gaps: ['unsupported-event'],
  })
})

it.each([
  ['CreateEvent', 'ref_created'],
  ['DeleteEvent', 'ref_deleted'],
])('names the repository in the %s of a whole repository', async (name, type) => {
  const { events } = await normalized(event(name, { ref_type: 'repository' }))

  expect(events[0]).toMatchObject({ type, subject: 'example/project' })
  expect(events[0].resource).toEqual({ kind: 'repository' })
})

const release = event('ReleaseEvent', { action: 'published', release: { id: 25 } })
const releasePath = repository + '/releases/25'

it('refuses a draft release', async () => {
  const draft = { id: 25, draft: true, tag_name: 'v1' }

  await expect(normalized(release, { [releasePath]: draft })).rejects.toThrow(refused)
})

it('names a release by its tag and does not publish a foreign link', async () => {
  const { events } = await normalized(release, {
    [releasePath]: {
      id: 25,
      tag_name: 'v1.2',
      html_url: 'https://evil.example/example/project/releases/v1.2',
    },
  })

  expect(events[0]).toMatchObject({
    type: 'release',
    subject: 'v1.2',
    resource: { id: 25, tag: 'v1.2' },
    url: 'https://github.com/example/project',
  })
})

it('names a release by its number when its detail is unavailable', async () => {
  const { events, gaps } = await normalized(release, { [releasePath]: reply(503) })

  expect(gaps).toEqual(['optional-detail-unavailable'])
  expect(events[0]).toMatchObject({
    subject: 'Release #25',
    url: 'https://github.com/example/project',
  })
})

const issue = event('IssuesEvent', { action: 'opened', issue: { number: 8 } })
const issuePath = repository + '/issues/8'

it.each<[string, object, Routes]>([
  [
    'an issue that is a pull request',
    issue,
    { [issuePath]: { number: 8, title: 'Actually PR', pull_request: {} } },
  ],
  [
    'an issue of someone else',
    issue,
    { [issuePath]: { number: 8, title: 'Wrong', user: maintainer } },
  ],
  [
    'a pull request of another number',
    event('PullRequestEvent', { action: 'opened', number: 7, pull_request: {} }),
    { [repository + '/pulls/7']: { ...pr, number: 999 } },
  ],
  [
    'a comment of someone else',
    event('IssueCommentEvent', {
      action: 'created',
      issue: { number: 8 },
      comment: { id: 24 },
    }),
    {
      [issuePath]: { number: 8, title: 'Issue' },
      [repository + '/issues/comments/24']: {
        id: 24,
        user: maintainer,
        html_url: 'https://github.com/example/project/issues/8#issuecomment-24',
      },
    },
  ],
])('refuses the detail of %s', async (_, record, routes) => {
  await expect(normalized(record, routes)).rejects.toThrow(refused)
})

it('refuses an archived login whose account was created at another time', async () => {
  const account = { ...renan, created_at: '2014-01-01T00:00:00Z' }
  const { client } = githubClient({ '/users/renanfranca': account })
  const star = event('WatchEvent', { action: 'started' })
  const unnumbered = { ...star, actor: { login: 'renanfranca' } }

  await expect(normalizeEvent(client, unnumbered, 'gharchive')).rejects.toThrow(refused)
})
