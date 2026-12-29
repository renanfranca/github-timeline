import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from './activity'
import { githubClient, reply, type RecordedCall, type Routes } from './github-routes'
import { maintainer, renan } from './public-activity'

export type Call = RecordedCall
export const publicRepo = (
  id: number,
  name: string,
  extra: Record<string, unknown> = {},
) => ({
  id,
  full_name: name,
  private: false,
  visibility: 'public',
  html_url: 'https://github.com/' + name,
  description: 'About ' + name,
  language: 'TypeScript',
  topics: ['demo'],
  stargazers_count: id,
  ...extra,
})

export function backfillFixture() {
  const sha = 'd'.repeat(40)
  const opened = opening({ sourceRefs: [{ source: 'gharchive', id: '1001' }] })
  const merged = opening({
    id: 'repo:42:pr_merged:7',
    type: 'pr_merged',
    timestamp: '2026-11-30T15:00:00Z',
    relationship: 'accepted_pr',
    actor: maintainer,
    author: renan,
    sourceRefs: [{ source: 'gharchive', id: '1002' }],
  })
  const issue = opening({
    id: 'repo:42:issue_opened:3',
    type: 'issue_opened',
    resource: { number: 3 },
    url: 'https://github.com/example/project/issues/3',
    timestamp: '2026-11-29T10:00:00Z',
    localDate: '2026-11-29',
    sourceRefs: [{ source: 'gharchive', id: '1003' }],
  })
  const comment = opening({
    id: 'repo:43:issue_comment:501',
    type: 'issue_comment',
    resource: { number: 2, id: 501 },
    repository: { id: 43, name: 'example/second' },
    url: 'https://github.com/example/second/issues/2#issuecomment-501',
    sourceRefs: [{ source: 'gharchive', id: '1004' }],
  } as Partial<TimelineEvent>)
  const commit = opening({
    id: 'repo:43:commit:' + sha,
    type: 'commit',
    relationship: 'author',
    author: renan,
    resource: { sha },
    repository: { id: 43, name: 'example/second' },
    url: 'https://github.com/example/second/commit/' + sha,
    sourceRefs: [{ source: 'gharchive', id: 'commit:' + sha }],
  } as Partial<TimelineEvent>)
  const push = opening({
    id: 'event:1006',
    type: 'push',
    resource: { ref: 'refs/heads/main' },
    repository: { id: 43, name: 'example/second' },
    url: 'https://github.com/example/second',
    sourceRefs: [{ source: 'gharchive', id: '1006' }],
  } as Partial<TimelineEvent>)
  const responses: Record<string, unknown> = {
    '/repos/example/project': publicRepo(42, 'example/project'),
    '/repos/example/second': publicRepo(43, 'example/second'),
    '/repos/example/project/pulls/7': {
      number: 7,
      user: renan,
      body: 'PR body',
      private: false,
    },
    '/repos/example/project/issues/3': { number: 3, user: renan, body: 'Issue body' },
    '/repos/example/second/issues/comments/501': {
      id: 501,
      user: renan,
      body: 'Comment body',
    },
    ['/repos/example/second/commits/' + sha]: {
      sha,
      author: renan,
      commit: { message: 'Commit subject\n\nCommit body' },
    },
  }
  return {
    events: [opening(), merged, issue, comment, commit, push].map((event, index) =>
      index === 0 ? opened : event,
    ),
    responses,
  }
}

export const exhausted = (reset: number) => ({
  'x-ratelimit-remaining': '0',
  'x-ratelimit-reset': String(reset / 1000),
})
const limitedReply = reply(403, exhausted(Date.parse('2026-12-21T13:00:00Z')), {
  message: 'API rate limit exceeded',
})

type FakeOptions = { limitAt?: number; statuses?: Record<string, number> }

// Refuses the paths in statuses, and every request from number limitAt on.
export function fakeClient(
  responses: Record<string, unknown>,
  calls: Call[],
  { limitAt = Infinity, statuses = {} }: FakeOptions = {},
) {
  const refused = Object.entries(statuses).map(([path, status]) => [path, reply(status)])
  const answers: Routes = { ...responses, ...Object.fromEntries(refused) }
  const answer = ({ path }: Call): unknown =>
    calls.length >= limitAt ? limitedReply : (answers[path] ?? reply(404))
  const now = () => Date.parse('2026-12-21T12:00:00Z')
  return githubClient({ '*': answer }, { token: 'test-token', now }, calls).client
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
