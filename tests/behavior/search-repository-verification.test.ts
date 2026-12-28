import { expect, it } from 'vitest'

import { normalizeSearch } from '../../scripts/timeline/normalize'
import { renan, repo } from '../fixtures/public-activity'
import { routedClient } from '../fixtures/routed-client'

const issueHit = {
  number: 8,
  user: renan,
  title: 'Opened issue',
  created_at: '2026-12-20T12:00:00Z',
  repository_url: 'https://api.github.com/repos/example/project',
  html_url: 'https://github.com/example/project/issues/8',
}
const issuePath = 'https://github.com/example/project/issues/8'

it.each([
  ['a complete public record', {}],
  ['a public record without the visibility field', { visibility: undefined }],
])('adopts the official repository identity from %s', async (_, overrides) => {
  const { client, paths } = routedClient({
    '/repos/example/project': { ...repo, ...overrides },
  })

  const event = await normalizeSearch(client, issueHit, 'issue_opened')

  expect(event?.repository).toEqual({ id: 42, name: 'example/project' })
  expect(paths).toEqual(['/repos/example/project'])
})

it.each([
  ['does not state that it is public', { private: undefined }],
  ['is private', { private: true }],
  ['has another visibility', { visibility: 'restricted' }],
  ['links elsewhere', { html_url: 'https://github.com/example/other' }],
  ['has no official name', { full_name: undefined }],
])('keeps only the searched name when the repository record %s', async (_, overrides) => {
  const { client } = routedClient({ '/repos/example/project': { ...repo, ...overrides } })

  const event = await normalizeSearch(client, issueHit, 'issue_opened')

  expect(event?.repository).toEqual({ name: 'example/project' })
})

it.each([
  ['another origin', 'https://evil.example/repos/example/project'],
  ['a prefix before the API path', 'https://api.github.com/x/repos/example/project'],
  ['a longer path', 'https://api.github.com/repos/example/project/issues'],
  ['a query', 'https://api.github.com/repos/example/project?x=1'],
  ['a fragment', 'https://api.github.com/repos/example/project#x'],
])('refuses a search hit whose repository address has %s', async (_, address) => {
  const { client, paths } = routedClient({ '/repos/example/project': repo })

  await expect(
    normalizeSearch(client, { ...issueHit, repository_url: address }, 'issue_opened'),
  ).rejects.toThrow('Public resource unavailable or ineligible')
  expect(paths).toEqual([])
})

it.each([
  ['public: false', { public: false }],
  ['private: true', { private: true }],
  ['private visibility', { visibility: 'private' }],
  ['internal visibility', { visibility: 'internal' }],
  ['a private repo', { repo: { private: true } }],
  ['a private repository', { repository: { private: true } }],
])('refuses a search hit marked with %s', async (_, marker) => {
  const { client, paths } = routedClient({ '/repos/example/project': repo })

  await expect(
    normalizeSearch(client, { ...issueHit, ...marker }, 'issue_opened'),
  ).rejects.toThrow('Public resource unavailable or ineligible')
  expect(paths).toEqual([])
})

it.each([
  ['the repository itself in another letter case', 'https://github.com/Example/PROJECT'],
  ['a page inside the repository', issuePath],
  [
    'the same repository in another letter case',
    'https://github.com/Example/PROJECT/issues/8',
  ],
])('publishes a link to %s', async (_, link) => {
  const { client } = routedClient({ '/repos/example/project': repo })

  const event = await normalizeSearch(
    client,
    { ...issueHit, html_url: link },
    'issue_opened',
  )

  expect(event?.url).toBe(link)
})

it.each([
  ['another origin', 'https://evil.example/example/project/issues/8'],
  ['a user name', 'https://someone@github.com/example/project/issues/8'],
  ['a password', 'https://:secret@github.com/example/project/issues/8'],
  ['a query', 'https://github.com/example/project/issues/8?x=1'],
  ['another repository', 'https://github.com/example/other/issues/8'],
  ['a repository sharing the prefix', 'https://github.com/example/project-two/issues/8'],
])('replaces a link with %s by the repository address', async (_, link) => {
  const { client } = routedClient({ '/repos/example/project': repo })

  const event = await normalizeSearch(
    client,
    { ...issueHit, html_url: link },
    'issue_opened',
  )

  expect(event?.url).toBe('https://github.com/example/project')
})
