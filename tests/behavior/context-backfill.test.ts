import { expect, it, vi } from 'vitest'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { backfillContext } from '../../scripts/timeline/context'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'
import { backfillFixture, fakeClient, publicRepo, tree, type Call } from '../fixtures/context-github-fakes'
import { contextStores, details, maintainer, read, renan } from '../fixtures/context-store'

const temporaryStore = contextStores()

it('resumes an interrupted backfill to the uninterrupted result, then makes no requests and changes no bytes', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-21T12:00:00Z'))
  try {
    const now = Date.parse('2026-12-21T12:00:00Z')
    const { events, responses } = backfillFixture()
    const prepare = () => {
      const fixture = temporaryStore(() => '2026-12-21T12:00:00Z')
      fixture.store.update({ events })
      return fixture
    }
    const interrupted = prepare()
    const uninterrupted = prepare()
    const before = interrupted.store.read().events

    const firstCalls: Call[] = []
    const first = await backfillContext(interrupted.store, fakeClient(responses, firstCalls, { limitAt: 4 }), undefined, now)
    expect(first.summary.pending).toBeGreaterThan(0)
    expect(first.exitCode).toBe(2)
    const second = await backfillContext(interrupted.store, fakeClient(responses, []), undefined, now)
    expect(second.summary.pending).toBe(0)
    expect(second.exitCode).toBe(0)
    const fullCalls: Call[] = []
    const full = await backfillContext(uninterrupted.store, fakeClient(responses, fullCalls), undefined, now)
    expect(full.summary).toMatchObject({ captured: 5, unavailable: 0, notAuthored: 0, pending: 0 })

    expect(tree(interrupted.store.root)).toEqual(tree(uninterrupted.store.root))
    expect(fullCalls.filter(call => call.path === '/repos/example/project/pulls/7')).toHaveLength(1)
    const settledBytes = tree(interrupted.store.root)
    const thirdCalls: Call[] = []
    const third = await backfillContext(interrupted.store, fakeClient(responses, thirdCalls), undefined, now)
    expect(thirdCalls).toEqual([])
    expect(third.summary).toMatchObject({ captured: 0, pending: 0 })
    expect(tree(interrupted.store.root)).toEqual(settledBytes)

    const after = interrupted.store.read()
    expect(after.events).toEqual(before)
    interrupted.store.prepare(interrupted.target)
    expect(details(interrupted.target).map(detail => [detail.id, detail.text])).toEqual([
      ['repo:42:issue_opened:3', 'Issue body'],
      ['repo:42:pr_merged:7', 'PR body'],
      ['repo:42:pr_opened:7', 'PR body'],
      ['repo:43:commit:' + 'd'.repeat(40), 'Commit subject\n\nCommit body'],
      ['repo:43:issue_comment:501', 'Comment body'],
    ])
    expect(read(interrupted.target, 'repositories.json').repositories.map((entry: { fullName?: string }) => entry.fullName)).toEqual(['example/project', 'example/second'])
  } finally { vi.useRealTimers() }
})

it('reports a deleted PR, a private repository and another author without publishing or retrying them', async () => {
  const now = Date.parse('2026-12-21T12:00:00Z')
  const { store, target } = temporaryStore(() => '2026-12-21T12:00:00Z')
  const deleted = opening({ id: 'repo:42:pr_opened:9', resource: { number: 9 }, url: 'https://github.com/example/project/pull/9' })
  const hidden = opening({ id: 'repo:44:pr_opened:1', resource: { number: 1 }, repository: { id: 44, name: 'example/hidden' }, url: 'https://github.com/example/hidden/pull/1' })
  const foreign = opening({ id: 'repo:42:issue_comment:77', type: 'issue_comment', resource: { number: 3, id: 77 }, url: 'https://github.com/example/project/issues/3#issuecomment-77' } as Partial<TimelineEvent>)
  const leaked = opening({ id: 'repo:42:pr_opened:10', resource: { number: 10 }, url: 'https://github.com/example/project/pull/10' })
  store.update({ events: [deleted, hidden, foreign, leaked] })
  const manifestPath = join(store.root, 'manifest.json')
  const raw = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const { logicalHash } = await import('../../scripts/timeline/known-events')
  raw.legacySources = Object.fromEntries([deleted, hidden, foreign, leaked].map(event => [logicalHash(event.id), 'missing']).sort())
  writeFileSync(manifestPath, JSON.stringify(raw, null, 2) + '\n')
  const responses = {
    '/repos/example/project': publicRepo(42, 'example/project'),
    '/repos/example/hidden': { ...publicRepo(44, 'example/hidden'), private: true, visibility: 'private' },
    '/repos/example/project/issues/comments/77': { id: 77, user: maintainer, body: 'Someone else wrote this' },
    '/repos/example/project/pulls/10': { number: 10, user: renan, body: 'Private text', base: { repo: { private: true } }, repository: { private: true } },
  }
  const calls: Call[] = []

  const result = await backfillContext(store, fakeClient(responses, calls), undefined, now)

  expect(result.summary).toMatchObject({ captured: 0, unavailable: 3, notAuthored: 1, pending: 0, repositories: { refreshed: 1, unavailable: 1, pending: 0 } })
  expect(calls.filter(call => call.path.startsWith('/repos/example/hidden'))).toEqual([{ path: '/repos/example/hidden', authenticated: false }])
  for (const call of calls) expect(call.authenticated).toBe(call.path.split('/').length > 4)
  const repositoryCheck = calls.findIndex(call => call.path === '/repos/example/project')
  expect(calls.findIndex(call => call.path.startsWith('/repos/example/project/'))).toBeGreaterThan(repositoryCheck)
  const snapshot = store.read()
  expect(JSON.stringify(snapshot.sources)).not.toContain('Private text')
  expect(snapshot.manifest.legacySources).toEqual(Object.fromEntries([
    [logicalHash(deleted.id), 'unavailable'], [logicalHash(hidden.id), 'unavailable'],
    [logicalHash(foreign.id), 'recovered'], [logicalHash(leaked.id), 'unavailable'],
  ].sort()))
  expect(Object.keys(snapshot.manifest.context!.unavailable).sort()).toEqual([deleted, hidden, leaked].map(event => logicalHash(event.id)).sort())
  store.prepare(target)
  expect(existsSync(join(target, 'details'))).toBe(false)
  expect(read(target, 'repositories.json').repositories.find((entry: { id: number }) => entry.id === 44)).toEqual({ id: 44, names: ['example/hidden'], unavailable: true })

  const again: Call[] = []
  const repeat = await backfillContext(store, fakeClient(responses, again), undefined, now)
  expect(again).toEqual([])
  expect(repeat.exitCode).toBe(0)
})

it('limits the backfill to events in an inclusive civil interval', async () => {
  const now = Date.parse('2026-12-21T12:00:00Z')
  const { store } = temporaryStore(() => '2026-12-21T12:00:00Z')
  const { events, responses } = backfillFixture()
  store.update({ events })
  const calls: Call[] = []

  const result = await backfillContext(store, fakeClient(responses, calls), { from: '2026-11-29', to: '2026-11-29' }, now)

  expect(calls.map(call => call.path)).toEqual(['/repos/example/project', '/repos/example/project/issues/3'])
  expect(result.summary).toMatchObject({ captured: 1, pending: 0 })
})

it('stores a backfilled commit with its message and per-file statistics but without diffs', async () => {
  const now = Date.parse('2026-12-21T12:00:00Z')
  const { store, target } = temporaryStore(() => '2026-12-21T12:00:00Z')
  const { events, responses } = backfillFixture()
  const commit = events.find(event => event.type === 'commit')!
  const sha = 'd'.repeat(40)
  responses['/repos/example/second/commits/' + sha] = {
    sha, author: renan, commit: { message: 'Fix the cursor' },
    files: [{ filename: 'src/a.ts', status: 'modified', additions: 3, deletions: 1, changes: 4, patch: '@@ -1 +1 @@ secret diff' }],
  }
  store.update({ events: [commit] })

  await backfillContext(store, fakeClient(responses, []), undefined, now)

  store.prepare(target)
  expect(details(target).map(detail => [detail.id, detail.text])).toEqual([[commit.id, 'Fix the cursor']])
  const exported = store.export({ from: commit.localDate, to: commit.localDate })
  const record = exported.records.find(entry => entry.record.sha === sha)!.record
  expect(record.files).toEqual([{ filename: 'src/a.ts', status: 'modified', additions: 3, deletions: 1, changes: 4 }])
  const objects = join(store.root, 'source-objects')
  for (const file of readdirSync(objects)) expect(readFileSync(join(objects, file), 'utf8')).not.toContain('secret diff')
})
