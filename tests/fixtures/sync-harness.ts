import { parsePeriod } from '../../src/timeline/calendar'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import {
  githubClient,
  type ClientOptions,
  type RecordedCall,
  type Routes,
} from './github-routes'

export type { RecordedCall } from './github-routes'

import { profile, renan, repo } from './public-activity'

export function syncStore(root: string, clock?: () => string): SnapshotStore {
  const store = new SnapshotStore(root, clock)
  store.initialize()
  return store
}

export const day = (date: string) => parsePeriod(new URLSearchParams({ date }), '')
export const interval = (from: string, to: string) =>
  parsePeriod(new URLSearchParams({ from, to }), '')

export const searchBody = (
  items: unknown[] = [],
  overrides: Record<string, unknown> = {},
) => ({
  total_count: items.length,
  incomplete_results: false,
  items,
  ...overrides,
})

export function pagedJson(value: unknown, nextUrl?: string): Response {
  const headers = new Headers({ 'content-type': 'application/json' })
  if (nextUrl) headers.set('link', `<${nextUrl}>; rel="next"`)
  return new Response(JSON.stringify(value), { headers })
}

export function nextSearchPage(url: URL, page: number): string {
  const next = new URL(url.href)
  next.searchParams.set('page', String(page))
  return next.href
}

export const commitHit = (
  sha: string,
  date: string,
  overrides: Record<string, unknown> = {},
) => ({
  sha,
  author: renan,
  repository: repo,
  html_url: 'https://github.com/example/project/commit/' + sha,
  commit: { author: { date }, message: 'Commit ' + sha.slice(0, 7) },
  ...overrides,
})

export const watchEvent = (
  id: string,
  createdAt: string,
  overrides: Record<string, unknown> = {},
) => ({
  id,
  type: 'WatchEvent',
  actor: renan,
  repo: { id: 42, name: 'example/project' },
  created_at: createdAt,
  payload: { action: 'started' },
  ...overrides,
})

export const mergedPrHit = (mergedAt?: string) => ({
  number: 7,
  user: renan,
  repository_url: 'https://api.github.com/repos/example/project',
  pull_request: mergedAt ? { merged_at: mergedAt } : {},
})

export const pushEvent = (
  id: string,
  createdAt: string,
  payload: Record<string, unknown> = {},
  overrides: Record<string, unknown> = {},
) => ({
  id,
  type: 'PushEvent',
  actor: renan,
  repo: { id: 42, name: 'example/project' },
  created_at: createdAt,
  payload: {
    ref: 'refs/heads/main',
    before: '1'.repeat(40),
    head: '2'.repeat(40),
    ...payload,
  },
  ...overrides,
})

const emptyAccount: Routes = {
  '/users/renanfranca': profile,
  '*/events/public': [],
  '/search/*': searchBody(),
  '/repos/example/project': repo,
}

// The empty public account of the subject, where the given routes come first.
export const syncRouteClient = (
  routes: Routes = {},
  options: ClientOptions = {},
): ReturnType<typeof githubClient> => githubClient([routes, emptyAccount], options)

export const searchQueries = (calls: RecordedCall[]): string[] =>
  calls.filter(({ path }) => path.startsWith('/search/')).map(({ query }) => query)

// Search knows one pull request, whose detail is the given one.
export const searchedPullRequest = (detail: unknown): ReturnType<typeof githubClient> =>
  syncRouteClient({
    '/search/issues is:pr': searchBody([mergedPrHit()]),
    '/repos/example/project/pulls/7': detail,
  })
