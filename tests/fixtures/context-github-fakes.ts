import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from './activity'
import { json, maintainer, renan } from './public-activity'

export type Call = { path: string; authenticated: boolean }
export const publicRepo = (id: number, name: string, extra: Record<string, unknown> = {}) => ({
  id, full_name: name, private: false, visibility: 'public', html_url: 'https://github.com/' + name,
  description: 'About ' + name, language: 'TypeScript', topics: ['demo'], stargazers_count: id, ...extra,
})

export function backfillFixture() {
  const sha = 'd'.repeat(40)
  const opened = opening({ sourceRefs: [{ source: 'gharchive', id: '1001' }] })
  const merged = opening({ id: 'repo:42:pr_merged:7', type: 'pr_merged', timestamp: '2026-11-30T15:00:00Z', relationship: 'accepted_pr', actor: maintainer, author: renan, sourceRefs: [{ source: 'gharchive', id: '1002' }] })
  const issue = opening({ id: 'repo:42:issue_opened:3', type: 'issue_opened', resource: { number: 3 }, url: 'https://github.com/example/project/issues/3', timestamp: '2026-11-29T10:00:00Z', localDate: '2026-11-29', sourceRefs: [{ source: 'gharchive', id: '1003' }] })
  const comment = opening({ id: 'repo:43:issue_comment:501', type: 'issue_comment', resource: { number: 2, id: 501 }, repository: { id: 43, name: 'example/second' }, url: 'https://github.com/example/second/issues/2#issuecomment-501', sourceRefs: [{ source: 'gharchive', id: '1004' }] } as Partial<TimelineEvent>)
  const commit = opening({ id: 'repo:43:commit:' + sha, type: 'commit', relationship: 'author', author: renan, resource: { sha }, repository: { id: 43, name: 'example/second' }, url: 'https://github.com/example/second/commit/' + sha, sourceRefs: [{ source: 'gharchive', id: 'commit:' + sha }] } as Partial<TimelineEvent>)
  const push = opening({ id: 'event:1006', type: 'push', resource: { ref: 'refs/heads/main' }, repository: { id: 43, name: 'example/second' }, url: 'https://github.com/example/second', sourceRefs: [{ source: 'gharchive', id: '1006' }] } as Partial<TimelineEvent>)
  const responses: Record<string, unknown> = {
    '/repos/example/project': publicRepo(42, 'example/project'),
    '/repos/example/second': publicRepo(43, 'example/second'),
    '/repos/example/project/pulls/7': { number: 7, user: renan, body: 'PR body', private: false },
    '/repos/example/project/issues/3': { number: 3, user: renan, body: 'Issue body' },
    '/repos/example/second/issues/comments/501': { id: 501, user: renan, body: 'Comment body' },
    ['/repos/example/second/commits/' + sha]: { sha, author: renan, commit: { message: 'Commit subject\n\nCommit body' } },
  }
  return { events: [opening(), merged, issue, comment, commit, push].map((event, index) => index === 0 ? opened : event), responses }
}

export function fakeClient(responses: Record<string, unknown>, calls: Call[], options: { limitAt?: number; statuses?: Record<string, number> } = {}) {
  return new GitHubRest({
    token: 'test-token', sleep: async () => {}, now: () => Date.parse('2026-12-21T12:00:00Z'),
    transport: async (input, init) => {
      const path = new URL(String(input)).pathname
      calls.push({ path, authenticated: new Headers(init?.headers).has('authorization') })
      if (options.limitAt !== undefined && calls.length >= options.limitAt) {
        return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Date.parse('2026-12-21T13:00:00Z') / 1000) } })
      }
      const status = options.statuses?.[path]
      if (status) return new Response(null, { status })
      return path in responses ? json(responses[path]) : new Response(null, { status: 404 })
    },
  })
}

export function tree(directory: string): Record<string, string> {
  const files: Record<string, string> = {}
  const visit = (path: string, prefix: string) => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (entry.name === '.lock') continue
      if (entry.isDirectory()) visit(join(path, entry.name), prefix + entry.name + '/')
      else files[prefix + entry.name] = readFileSync(join(path, entry.name), 'utf8')
    }
  }
  visit(directory, '')
  return files
}

export type SyncState = { feed: unknown[]; pr: Record<string, unknown>; prStatus?: number; lanesStatus?: number; feedExhausted?: boolean; repoStatus?: number }
export function syncClient(state: SyncState, calls: Call[]) {
  return new GitHubRest({ sleep: async () => {}, transport: async (input, init) => {
    const url = new URL(String(input))
    calls.push({ path: url.pathname, authenticated: new Headers(init?.headers).has('authorization') })
    if (url.pathname === '/users/renanfranca') return json({ ...renan, created_at: '2013-11-22T16:03:44Z' })
    if (state.lanesStatus && (url.pathname.endsWith('/events/public') || url.pathname.startsWith('/search/'))) return new Response(null, { status: state.lanesStatus })
    if (url.pathname.endsWith('/events/public')) {
      const exhausted = { 'content-type': 'application/json', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Date.now() / 1000 + 3600) }
      return state.feedExhausted ? new Response(JSON.stringify(state.feed), { headers: exhausted }) : json(state.feed)
    }
    if (url.pathname.startsWith('/search/')) return json({ total_count: 0, incomplete_results: false, items: [] })
    if (url.pathname === '/repos/example/project') return state.repoStatus ? new Response(null, { status: state.repoStatus }) : json(publicRepo(42, 'example/project', { stargazers_count: calls.length }))
    if (url.pathname === '/repos/example/project/pulls/7') return state.prStatus ? new Response(null, { status: state.prStatus }) : json(state.pr)
    return new Response(null, { status: 404 })
  } })
}
export const pullRequest = { number: 7, title: 'Seed improvement', html_url: 'https://github.com/example/project/pull/7' }
export const openedEvent = { id: '2001', type: 'PullRequestEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-12-19T15:00:00Z', payload: { action: 'opened', number: 7, pull_request: pullRequest } }
