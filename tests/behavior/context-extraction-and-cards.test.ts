import { expect, it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { backfillContext, repositoryHash } from '../../scripts/timeline/context'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'
import { fakeClient, publicRepo, type Call } from '../fixtures/context-github-fakes'
import { capture, contextStores, details, read, renan } from '../fixtures/context-store'

const temporaryStore = contextStores()
const now = Date.parse('2026-12-21T12:00:00Z')

it('backfills review, review comments with path and line rules, release, and settles body null without retrying', async () => {
  const { store, target } = temporaryStore(() => '2026-12-21T12:00:00Z')
  const longPath = 'src/' + 'a'.repeat(1020)
  const review = opening({
    id: 'repo:42:review:701', type: 'review', resource: { number: 7, id: 701, outcome: 'APPROVED' },
  } as Partial<TimelineEvent>)
  const withLine = opening({
    id: 'repo:42:review_comment:601', type: 'review_comment', resource: { number: 7, id: 601 },
    url: 'https://github.com/example/project/pull/7#discussion_r601',
  } as Partial<TimelineEvent>)
  const fallbackLine = opening({
    id: 'repo:42:review_comment:602', type: 'review_comment', resource: { number: 7, id: 602 },
    url: 'https://github.com/example/project/pull/7#discussion_r602',
  } as Partial<TimelineEvent>)
  const release = opening({
    id: 'event:801', type: 'release', resource: { id: 801, tag: 'v1' },
    sourceRefs: [{ source: 'rest-events', id: '801' }],
  } as Partial<TimelineEvent>)
  const nullBody = opening({ id: 'repo:42:pr_opened:9', resource: { number: 9 }, url: 'https://github.com/example/project/pull/9' })
  store.update({ events: [review, withLine, fallbackLine, release, nullBody] })
  const responses: Record<string, unknown> = {
    '/repos/example/project': publicRepo(42, 'example/project'),
    '/repos/example/project/pulls/7/reviews/701': { id: 701, user: renan, body: 'Looks good' },
    '/repos/example/project/pulls/comments/601': { id: 601, user: renan, body: 'Line note', path: longPath, line: 24, original_line: 12 },
    '/repos/example/project/pulls/comments/602': { id: 602, user: renan, body: 'Fallback note', path: '   ', line: 0, original_line: 18 },
    '/repos/example/project/releases/801': { id: 801, author: renan, body: 'Release notes' },
    '/repos/example/project/pulls/9': { number: 9, user: renan, body: null },
  }
  const calls: Call[] = []

  const first = await backfillContext(store, fakeClient(responses, calls), undefined, now)

  expect(first.exitCode).toBe(0)
  expect(first.summary).toMatchObject({ captured: 5, unavailable: 0, notAuthored: 0, pending: 0 })
  expect(calls.map(call => call.path)).toEqual([
    '/repos/example/project',
    '/repos/example/project/pulls/7/reviews/701',
    '/repos/example/project/pulls/9',
    '/repos/example/project/pulls/comments/601',
    '/repos/example/project/pulls/comments/602',
    '/repos/example/project/releases/801',
  ])
  store.prepare(target)
  expect(details(target)).toEqual([
    expect.objectContaining({ id: release.id, kind: 'release', text: 'Release notes' }),
    expect.objectContaining({ id: review.id, kind: 'review', text: 'Looks good' }),
    expect.objectContaining({ id: withLine.id, kind: 'review_comment', text: 'Line note', path: longPath.slice(0, 1000), line: 24 }),
    expect.objectContaining({ id: fallbackLine.id, kind: 'review_comment', text: 'Fallback note', line: 18 }),
  ])

  const retryCalls: Call[] = []
  const second = await backfillContext(store, fakeClient(responses, retryCalls), undefined, now)
  expect(second.exitCode).toBe(0)
  expect(retryCalls).toEqual([])
})

it('extracts details from JSON string payloads and top-level commits while ignoring malformed payloads', () => {
  const { store, target } = temporaryStore()
  const sha = 'c'.repeat(40)
  const issue = opening({
    id: 'repo:42:issue_opened:3', type: 'issue_opened', resource: { number: 3 },
    url: 'https://github.com/example/project/issues/3',
  } as Partial<TimelineEvent>)
  const commit = opening({
    id: 'repo:42:commit:' + sha, type: 'commit', relationship: 'author', author: renan, resource: { sha },
  } as Partial<TimelineEvent>)
  store.update({
    events: [issue, commit],
    captures: [
      capture([issue], { id: '1', payload: '{broken' }, { source: 'rest-events' }),
      capture([issue], { id: '2', payload: JSON.stringify({ issue: { number: 3, user: renan, body: 'From string payload' } }) }, { source: 'rest-events' }),
      capture([commit], { commits: [{ sha, commit: { message: 'From compare array' } }] }, { source: 'rest-events' }),
    ],
  })

  store.prepare(target)

  expect(details(target)).toEqual([
    { id: commit.id, kind: 'commit', text: 'From compare array', capturedAt: '2026-11-30T13:00:00Z' },
    { id: issue.id, kind: 'issue', text: 'From string payload', capturedAt: '2026-11-30T13:00:00Z' },
  ])
})

it('groups provisional repositories by unique id match, keeps solo provisional entries, and splits ambiguous names', () => {
  const { store, target } = temporaryStore()
  const pr = (id: string, name: string, number: number, repoId?: number) => opening({
    id,
    repository: repoId !== undefined ? { id: repoId, name } : { name },
    resource: { number },
    url: `https://github.com/${name}/pull/${number}`,
  })
  const events: TimelineEvent[] = [
    pr('repo:42:pr_opened:1', 'example/project', 1, 42),
    pr('repo:example/project:pr_opened:2', 'example/Project', 2),
    pr('repo:example/solo:pr_opened:1', 'example/Solo', 1),
    pr('repo:60:pr_opened:1', 'example/shared', 1, 60),
    pr('repo:61:pr_opened:1', 'example/shared', 1, 61),
    pr('repo:example/shared:pr_opened:2', 'example/shared', 2),
  ]
  store.update({
    events,
    captures: [
      capture([], publicRepo(42, 'example/project'), { identity: '/repos/example/project', kind: 'detail' }),
      capture([], publicRepo(55, 'example/solo'), { identity: '/repos/example/solo', kind: 'detail' }),
    ],
  })

  store.prepare(target)

  const repos = read(target, 'repositories.json').repositories as Array<{ id?: number; names: string[]; fullName?: string; unavailable?: true }>
  expect(repos).toEqual([
    expect.objectContaining({ id: 42, names: ['example/Project', 'example/project'], fullName: 'example/project' }),
    { names: ['example/shared'], unavailable: true },
    { id: 60, names: ['example/shared'], unavailable: true },
    { id: 61, names: ['example/shared'], unavailable: true },
    expect.objectContaining({ names: ['example/Solo'], fullName: 'example/solo' }),
  ])
  expect(repos.find(entry => entry.names[0] === 'example/Solo')).not.toHaveProperty('id')
})

it('recovers a repository from unavailable when a newer valid observation exists, rejects invalid records, and sanitizes metadata', () => {
  const { store, target } = temporaryStore()
  const event = opening()
  const overlongDescription = 'd'.repeat(5100)
  store.update({
    events: [event],
    captures: [
      capture([], publicRepo(42, 'example/project', { description: 'Too old' }), { identity: '/repos/example/project', kind: 'detail', capturedAt: '2026-11-30T09:00:00Z' }),
      capture([], publicRepo(42, 'example/project', {
        description: overlongDescription,
        language: '   ',
        topics: ['valid', '', 'x'.repeat(201), 123],
        stargazers_count: -5,
      }), { identity: '/repos/example/project', kind: 'detail', capturedAt: '2026-12-01T12:00:00Z', day: '2026-12-01' }),
      capture([], publicRepo(42, 'example/project', { visibility: 'internal' }), { identity: '/repos/example/project', kind: 'detail', capturedAt: '2026-12-02T00:00:00Z', day: '2026-12-02' }),
      capture([], publicRepo(42, 'example/project', { html_url: 'https://evil.example/project' }), { identity: '/repos/example/project', kind: 'detail', capturedAt: '2026-12-02T01:00:00Z', day: '2026-12-02' }),
    ],
  })
  const manifestPath = join(store.root, 'manifest.json')
  const raw = JSON.parse(readFileSync(manifestPath, 'utf8'))
  raw.context = { pending: [], unavailable: {}, repositories: { [repositoryHash({ id: 42, name: 'example/project' })]: '2026-11-30T10:00:00Z' } }
  writeFileSync(manifestPath, JSON.stringify(raw, null, 2) + '\n')

  store.prepare(target)

  expect(read(target, 'repositories.json').repositories).toEqual([{
    id: 42,
    names: ['example/project'],
    fullName: 'example/project',
    description: overlongDescription.slice(0, 5000),
    language: null,
    topics: ['valid'],
    stars: 0,
    collectedAt: '2026-12-01T12:00:00Z',
    url: 'https://github.com/example/project',
  }])
})
