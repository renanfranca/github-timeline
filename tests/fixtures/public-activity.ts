import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'

export const renan = { id: 6011616, login: 'renanfranca' }
export const profile = { ...renan, created_at: '2013-11-22T16:03:44Z' }
export const maintainer = { id: 99, login: 'maintainer' }
export const repo = { id: 42, full_name: 'example/project', private: false, visibility: 'public', html_url: 'https://github.com/example/project' }
export const pr = {
  number: 7, user: renan, title: 'Seed improvement', created_at: '2026-11-30T12:09:08Z',
  merged_at: '2026-11-30T12:28:52Z', merged_by: maintainer,
  html_url: 'https://github.com/example/project/pull/7',
}
export const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })

export const emptySearchClient = (queries: string[]) => new GitHubRest({ transport: async input => {
  const url = new URL(String(input))
  if (url.pathname === '/users/renanfranca') return json(profile)
  if (url.pathname.endsWith('/events/public')) return json([])
  queries.push(url.searchParams.get('q') ?? '')
  return json({ total_count: 0, incomplete_results: false, items: [] })
} })

export const searchedPullRequestClient = (detail: typeof pr, queries: string[] = []) => new GitHubRest({ transport: async input => {
  const url = new URL(String(input))
  if (url.pathname === '/search/issues' || url.pathname === '/search/commits') {
    const query = url.searchParams.get('q') ?? ''
    queries.push(query)
    const items = query.includes('is:pr') ? [{ number: 7, repository_url: 'https://api.github.com/repos/example/project' }] : []
    return json({ total_count: items.length, incomplete_results: false, items })
  }
  if (url.pathname === '/repos/example/project/pulls/7') return json(detail)
  if (url.pathname === '/repos/example/project') return json(repo)
  return new Response(null, { status: 404 })
} })
