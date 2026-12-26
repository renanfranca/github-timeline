import { parsePeriod } from '../../src/timeline/calendar'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { json, profile, renan, repo } from './public-activity'

export type RecordedCall = { path: string; query: string; page: string; authenticated: boolean }
export type RouteHandler = (url: URL, call: RecordedCall) => Response | undefined | Promise<Response | undefined>
export type ClientOptions = { token?: string; now?: () => number; retryAt?: number; publicRetryAt?: number }

export function syncStore(root: string, clock?: () => string): SnapshotStore {
  const store = new SnapshotStore(root, clock)
  store.initialize()
  return store
}

export const day = (date: string) => parsePeriod(new URLSearchParams({ date }), '')
export const interval = (from: string, to: string) => parsePeriod(new URLSearchParams({ from, to }), '')

export const searchBody = (items: unknown[] = [], overrides: Record<string, unknown> = {}) => ({
  total_count: items.length, incomplete_results: false, items, ...overrides,
})

export function pagedJson(value: unknown, nextUrl?: string, extraHeaders: Record<string, string> = {}): Response {
  const headers = new Headers({ 'content-type': 'application/json', ...extraHeaders })
  if (nextUrl) headers.set('link', `<${nextUrl}>; rel="next"`)
  return new Response(JSON.stringify(value), { headers })
}

export function nextSearchPage(url: URL, page: number): string {
  const next = new URL(url.href)
  next.searchParams.set('page', String(page))
  return next.href
}

export const commitHit = (sha: string, date: string, overrides: Record<string, unknown> = {}) => ({
  sha, author: renan, repository: repo,
  html_url: 'https://github.com/example/project/commit/' + sha,
  commit: { author: { date }, message: 'Commit ' + sha.slice(0, 7) },
  ...overrides,
})

export const watchEvent = (id: string, createdAt: string, overrides: Record<string, unknown> = {}) => ({
  id, type: 'WatchEvent', actor: renan, repo: { id: 42, name: 'example/project' },
  created_at: createdAt, payload: { action: 'started' }, ...overrides,
})

export const mergedPrHit = (mergedAt?: string) => ({
  number: 7, user: renan, repository_url: 'https://api.github.com/repos/example/project',
  pull_request: mergedAt ? { merged_at: mergedAt } : {},
})

export const pushEvent = (
  id: string, createdAt: string, payload: Record<string, unknown> = {}, overrides: Record<string, unknown> = {},
) => ({
  id, type: 'PushEvent', actor: renan, repo: { id: 42, name: 'example/project' },
  created_at: createdAt,
  payload: { ref: 'refs/heads/main', before: '1'.repeat(40), head: '2'.repeat(40), ...payload },
  ...overrides,
})

function defaultResponse(url: URL): Response {
  if (url.pathname === '/users/renanfranca') return json(profile)
  if (url.pathname.endsWith('/events/public')) return json([])
  if (url.pathname.startsWith('/search/')) return json(searchBody())
  if (url.pathname === '/repos/example/project') return json(repo)
  return new Response(null, { status: 404 })
}

export function syncRouteClient(route: RouteHandler = () => undefined, options: ClientOptions = {}) {
  const calls: RecordedCall[] = []
  const client = new GitHubRest({
    ...options,
    sleep: async () => {},
    transport: async (input, init) => {
      const url = new URL(String(input))
      const call: RecordedCall = {
        path: url.pathname,
        query: url.searchParams.get('q') ?? '',
        page: url.searchParams.get('page') ?? '1',
        authenticated: new Headers(init?.headers).has('authorization'),
      }
      calls.push(call)
      return (await route(url, call)) ?? defaultResponse(url)
    },
  })
  return { client, calls }
}
