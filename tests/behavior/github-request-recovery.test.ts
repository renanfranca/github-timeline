import { expect, it } from 'vitest'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { json } from '../fixtures/public-activity'

it('follows a redirect inside the public scope and refuses one that leaves it or names no location', async () => {
  const requested: string[] = []
  const client = new GitHubRest({ transport: async input => {
    const url = new URL(String(input))
    requested.push(url.pathname + url.search)
    if (url.pathname === '/repos/example/old') return new Response(null, { status: 301, headers: { location: '/repos/example/new' } })
    if (url.pathname === '/search/issues') return new Response(null, { status: 302, headers: { location: '/search/issues?q=other' } })
    if (url.pathname === '/repos/example/missing') return new Response(null, { status: 307 })
    return json({ full_name: 'example/new' })
  } })

  const moved = await client.request('/repos/example/old')

  expect(moved.body).toEqual({ full_name: 'example/new' })
  expect(requested).toEqual(['/repos/example/old', '/repos/example/new'])
  await expect(client.request('/search/issues?q=author%3Arenanfranca')).rejects.toThrow('Invalid public-source redirect')
  await expect(client.request('/repos/example/missing')).rejects.toThrow('HTTP 307')
})

it('retries a failed transport with growing pauses and reports a transport failure after the third attempt', async () => {
  const pauses: number[] = []
  let failures = 2
  const recovering = new GitHubRest({ sleep: async ms => { pauses.push(ms) }, transport: async () => {
    if (failures-- > 0) throw new Error('connection reset')
    return json({ ok: true })
  } })
  const broken = new GitHubRest({ sleep: async ms => { pauses.push(ms) }, transport: async () => { throw new Error('connection reset') } })

  const recovered = await recovering.request('/repos/example/project')

  expect(recovered.body).toEqual({ ok: true })
  expect(pauses).toEqual([250, 500])
  await expect(broken.request('/repos/example/project')).rejects.toThrow('GitHub transport failed')
  expect(pauses).toEqual([250, 500, 250, 500])
})
