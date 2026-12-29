import { expect, it } from 'vitest'
import { githubClient, reply } from '../fixtures/github-routes'
import { json } from '../fixtures/public-activity'
import { scriptedGitHub } from '../fixtures/scripted-github'

it('follows a redirect inside the public scope and refuses one that leaves it or names no location', async () => {
  const { client, calls } = githubClient({
    '/repos/example/old': reply(301, { location: '/repos/example/new' }),
    '/search/issues': reply(302, { location: '/search/issues?q=other' }),
    '/repos/example/missing': reply(307),
    '/repos/example/new': { full_name: 'example/new' },
  })

  const moved = await client.request('/repos/example/old')

  expect(moved.body).toEqual({ full_name: 'example/new' })
  expect(calls.map(({ path }) => path)).toEqual([
    '/repos/example/old',
    '/repos/example/new',
  ])
  await expect(client.request('/search/issues?q=author%3Arenanfranca')).rejects.toThrow(
    'Invalid public-source redirect',
  )
  await expect(client.request('/repos/example/missing')).rejects.toThrow('HTTP 307')
})

it('retries a failed transport with growing pauses and reports a transport failure after the third attempt', async () => {
  const reset = (): never => {
    throw new Error('connection reset')
  }
  const recovering = scriptedGitHub([reset, reset, () => json({ ok: true })])
  const broken = scriptedGitHub([reset])

  const recovered = await recovering.client.request('/repos/example/project')

  expect(recovered.body).toEqual({ ok: true })
  expect(recovering.pauses).toEqual([250, 500])
  await expect(broken.client.request('/repos/example/project')).rejects.toThrow(
    'GitHub transport failed',
  )
  expect(broken.pauses).toEqual([250, 500])
})
