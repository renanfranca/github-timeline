import { expect, it } from 'vitest'

import { nextPage } from '../../scripts/timeline/adapters/github-rest'
import { scriptedGitHub, status } from '../fixtures/scripted-github'

const api = 'https://api.github.com'
const publicFeed = '/users/renanfranca/events/public'
const ok = status(200, {}, '{"ok":true}')
const redirect = (location: string) => status(302, { location })
const linkTo = (url: string) => new Headers({ link: `<${url}>; rel="next"` })

it('asks for the versioned GitHub media type and handles redirects itself', async () => {
  const { client, calls } = scriptedGitHub([ok])

  await client.request('/repos/example/project')

  expect(calls).toEqual([
    {
      url: `${api}/repos/example/project`,
      init: {
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        redirect: 'manual',
        signal: expect.any(AbortSignal),
      },
    },
  ])
})

it('sends the token only with authenticated requests', async () => {
  const { client, calls } = scriptedGitHub([ok], { token: 'test-token' })

  await client.request('/repos/example/project')
  await client.request('/repos/example/project', true)

  const authorizations = calls.map(({ init }) =>
    new Headers(init?.headers).get('authorization'),
  )
  expect(authorizations).toEqual(['Bearer test-token', null])
})

it.each([
  'https://github.example/repos/example/project',
  'http://api.github.com/repos/example/project',
  'https://user@api.github.com/repos/example/project',
  'https://:secret@api.github.com/repos/example/project',
])('never contacts the untrusted address %s', async (address) => {
  const direct = scriptedGitHub([ok])
  const redirected = scriptedGitHub([redirect(address), ok])

  await expect(direct.client.request(address)).rejects.toThrow('Invalid GitHub API URL')
  await expect(redirected.client.request('/repos/example/old')).rejects.toThrow(
    'Invalid GitHub API URL',
  )

  expect(direct.calls).toEqual([])
  expect(redirected.calls.map(({ url }) => url)).toEqual([`${api}/repos/example/old`])
})

it.each([
  [publicFeed, '/user/6011616/events/public?page=2'],
  ['/user/6011616/events/public', publicFeed],
  ['/search/issues?q=mine', '/search/issues?q=mine&page=2'],
])('follows a redirect from %s to %s', async (from, to) => {
  const { client, calls } = scriptedGitHub([redirect(to), ok])

  await client.request(from)

  expect(calls.map(({ url }) => url)).toEqual([api + from, api + to])
})

it.each([
  [publicFeed, '/users/renanfranca/events'],
  [publicFeed, '/users/someone-else/events/public'],
  ['/search/issues?q=mine', '/search/commits?q=mine'],
  ['/search/issues?q=mine', '/search/issues?q=theirs'],
])('refuses a redirect from %s to %s', async (from, to) => {
  const { client, calls } = scriptedGitHub([redirect(to), ok])

  await expect(client.request(from)).rejects.toThrow('Invalid public-source redirect')

  expect(calls).toHaveLength(1)
})

it('gives up after three redirects', async () => {
  const { client, calls } = scriptedGitHub([redirect('/repos/example/next')])

  await expect(client.request('/repos/example/old')).rejects.toThrow(
    'GitHub transport failed',
  )

  expect(calls).toHaveLength(3)
})

it.each(['; rel="next"', ';rel="next"', ';  rel="next"'])(
  'finds the next page in a link header written as <url>%s',
  (relation) => {
    const next = `${api}/search/issues?q=mine&page=3`
    const previous = `<${api}/search/issues?q=mine&page=1>; rel="prev"`
    const headers = new Headers({ link: `${previous}, <${next}>${relation}` })

    expect(nextPage(headers, '/search/issues?q=mine&page=2')).toBe(next)
  },
)

it('finds no next page without a link to one', () => {
  const lastPage = new Headers({ link: `<${api}/search/issues?q=mine>; rel="first"` })

  expect(nextPage(lastPage, '/search/issues?q=mine')).toBeUndefined()
  expect(nextPage(new Headers(), '/search/issues?q=mine')).toBeUndefined()
})

it.each([
  ['/repos/example/project/commits', 'https://github.example/repos/example/project'],
  ['/repos/example/project/commits', 'https://user@api.github.com/repositories/42'],
  ['/repos/example/project/commits', 'https://:secret@api.github.com/repositories/42'],
  [publicFeed, `${api}/users/someone-else/events/public?page=2`],
  ['/search/issues?q=mine', `${api}/search/issues?q=theirs&page=2`],
])('refuses a next page of %s at %s', (current, next) => {
  expect(() => nextPage(linkTo(next), current)).toThrow('Invalid pagination URL')
})
