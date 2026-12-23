import { afterEach, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import type { Capture } from '../../scripts/timeline/adapters/source-store'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { backfillContext, repositoryHash } from '../../scripts/timeline/context'
import { logicalHash } from '../../scripts/timeline/known-events'
import { synchronize } from '../../scripts/timeline/synchronize'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

const renan = { id: 6011616, login: 'renanfranca' }
const maintainer = { id: 99, login: 'maintainer' }

function temporaryStore(clock = () => '2026-12-20T13:00:00Z') {
  const root = mkdtempSync(join(tmpdir(), 'timeline-context-'))
  roots.push(root)
  const store = new SnapshotStore(join(root, 'timeline-data'), clock)
  store.initialize()
  return { root, store, target: join(root, 'public') }
}

function capture(events: TimelineEvent[], record: Record<string, unknown>, overrides: Partial<Capture> = {}): Capture {
  return {
    source: 'rest-search', identity: 'capture:' + events.map(event => event.id).join(','), day: events[0]?.localDate ?? '2026-11-30',
    capturedAt: '2026-11-30T13:00:00Z', kind: 'original', events, record, ...overrides,
  }
}

function read(target: string, file: string) {
  return JSON.parse(readFileSync(join(target, file), 'utf8'))
}

it('publishes a subject-authored PR description and withholds the description of a PR authored by someone else', () => {
  const { store, target } = temporaryStore()
  const authored = opening()
  const merged = opening({
    id: 'repo:42:pr_merged:8', type: 'pr_merged', timestamp: '2026-11-30T15:00:00Z', resource: { number: 8 },
    url: 'https://github.com/example/project/pull/8', sourceRefs: [{ source: 'rest-search', id: 'pr_merged:8' }],
  })
  store.update({ events: [authored, merged], captures: [
    capture([authored], { number: 7, user: renan, body: 'Adds the **timeline**.' }),
    capture([merged], { number: 8, user: maintainer, merged_by: renan, body: 'Maintainer text' }, { capturedAt: '2026-11-30T16:00:00Z' }),
  ] })

  store.prepare(target)

  const manifest = read(target, 'manifest.json')
  expect(manifest.version).toBe(2)
  expect(manifest.months[0].details).toMatchObject({ filename: 'details/2026/2026-11.json', count: 1 })
  const monthly = read(target, '2026/2026-11.json')
  expect(monthly.version).toBe(2)
  expect(monthly.events.map((event: { id: string; details?: true }) => [event.id, event.details])).toEqual([
    [merged.id, undefined], [authored.id, true],
  ])
  expect(read(target, 'details/2026/2026-11.json')).toEqual({ version: 2, month: '2026-11', details: [
    { id: authored.id, kind: 'pr', text: 'Adds the **timeline**.', capturedAt: '2026-11-30T13:00:00Z' },
  ] })
  expect(readFileSync(join(target, 'details/2026/2026-11.json'), 'utf8')).not.toContain('Maintainer text')
  expect(existsSync(join(target, 'repositories.json'))).toBe(true)
  expect(store.validatePublic(target)).toMatch(/^[a-f0-9]{64}$/)
})

function details(target: string, month = '2026-11') {
  return read(target, 'details/' + month.slice(0, 4) + '/' + month + '.json').details as Record<string, unknown>[]
}

it('extracts subject text from event payloads, comment details, commit records and releases by authorship', () => {
  const { store, target } = temporaryStore()
  const sha = 'a'.repeat(40)
  const searchSha = 'b'.repeat(40)
  const base = { timestamp: '2026-11-30T12:00:00Z', url: 'https://github.com/example/project' }
  const comment = opening({ ...base, id: 'repo:42:issue_comment:501', type: 'issue_comment', resource: { number: 3, id: 501 }, url: 'https://github.com/example/project/issues/3#issuecomment-501' } as Partial<TimelineEvent>)
  const reviewComment = opening({ ...base, id: 'repo:42:review_comment:601', type: 'review_comment', resource: { number: 7, id: 601 }, url: 'https://github.com/example/project/pull/7#discussion_r601' } as Partial<TimelineEvent>)
  const review = opening({ ...base, id: 'repo:42:review:701', type: 'review', resource: { number: 7, id: 701, outcome: 'APPROVED' } } as Partial<TimelineEvent>)
  const pushed = opening({ ...base, id: 'repo:42:commit:' + sha, type: 'commit', relationship: 'author', author: renan, resource: { sha } } as Partial<TimelineEvent>)
  const searched = opening({ ...base, id: 'repo:42:commit:' + searchSha, type: 'commit', relationship: 'author', author: renan, resource: { sha: searchSha } } as Partial<TimelineEvent>)
  const release = opening({ ...base, id: 'event:801', type: 'release', resource: { id: 801, tag: 'v1' }, sourceRefs: [{ source: 'rest-events', id: '801' }] } as Partial<TimelineEvent>)
  const events = [comment, reviewComment, review, pushed, searched, release]
  store.update({ events, captures: [
    capture([comment], { id: '9001', type: 'IssueCommentEvent', payload: { issue: { number: 3, user: maintainer, body: 'Issue body by someone else' }, comment: { id: 501, user: renan, body: 'Subject comment' } } }, { source: 'rest-events' }),
    capture([reviewComment], { id: 601, user: renan, body: 'Rename this', path: 'src/app.ts', line: null, original_line: 12 }, { kind: 'detail' }),
    capture([review], { id: 701, user: renan, body: '   ' }, { kind: 'detail' }),
    capture([pushed], { id: '9002', type: 'PushEvent', payload: { commits: [{ sha, message: 'Subject line\n\nBody paragraph' }] } }, { source: 'rest-events' }),
    capture([searched], { sha: searchSha, author: renan, commit: { message: 'Search commit message' } }),
    capture([release], { id: 801, author: maintainer, body: 'Release notes by maintainer' }, { kind: 'detail' }),
  ] })

  store.prepare(target)

  expect(details(target)).toEqual([
    { id: pushed.id, kind: 'commit', text: 'Subject line\n\nBody paragraph', capturedAt: '2026-11-30T13:00:00Z' },
    { id: searched.id, kind: 'commit', text: 'Search commit message', capturedAt: '2026-11-30T13:00:00Z' },
    { id: comment.id, kind: 'issue_comment', text: 'Subject comment', capturedAt: '2026-11-30T13:00:00Z' },
    { id: reviewComment.id, kind: 'review_comment', text: 'Rename this', capturedAt: '2026-11-30T13:00:00Z', path: 'src/app.ts', line: 12 },
  ])
})

it('keeps the earliest captured subject text and its capture date regardless of insertion order', () => {
  for (const order of ['earliest-first', 'latest-first']) {
    const { store, target } = temporaryStore()
    const event = opening()
    const first = capture([event], { number: 7, user: renan, body: 'Original description' }, { capturedAt: '2026-11-30T13:00:00Z', kind: 'detail', identity: '/repos/example/project/pulls/7' })
    const edited = capture([event], { number: 7, user: renan, body: 'Edited description' }, { capturedAt: '2026-12-02T13:00:00Z', day: '2026-12-02', kind: 'detail', identity: '/repos/example/project/pulls/7' })
    store.update({ events: [event] })
    for (const item of order === 'earliest-first' ? [first, edited] : [edited, first]) store.update({ captures: [item] })

    store.prepare(target)

    expect(details(target)).toEqual([{ id: event.id, kind: 'pr', text: 'Original description', capturedAt: '2026-11-30T13:00:00Z' }])
  }
})

it('cuts long text at the code point limit without splitting a character and keeps the full source text', () => {
  const { root, store, target } = temporaryStore()
  const event = opening()
  const body = 'a'.repeat(19999) + '😀' + 'b'.repeat(5000)
  store.update({ events: [event], captures: [capture([event], { number: 7, user: renan, body })] })

  store.prepare(target)

  const [detail] = details(target)
  const text = detail.text as string
  expect(Array.from(text)).toHaveLength(20000)
  expect(text.endsWith('😀')).toBe(true)
  expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(text)).toBe(false)
  expect(detail.truncated).toBe(true)
  const sources = store.read().sources
  expect(sources.some(item => item.record.body === body)).toBe(true)
  expect(readFileSync(join(root, 'timeline-data/source-objects', sources[0].digest + '.json'), 'utf8')).toContain('b'.repeat(5000))
})

it('publishes the latest public repository observation, the unavailable form, and one entry across a rename', async () => {
  const { store, target } = temporaryStore()
  const event = opening()
  const renamed = opening({ id: 'repo:42:pr_opened:9', resource: { number: 9 }, repository: { id: 42, name: 'example/renamed' }, url: 'https://github.com/example/renamed/pull/9', timestamp: '2026-11-30T14:00:00Z' })
  const other = opening({ id: 'repo:43:pr_opened:1', resource: { number: 1 }, repository: { id: 43, name: 'example/gone' }, url: 'https://github.com/example/gone/pull/1' })
  const unseen = opening({ id: 'repo:44:pr_opened:1', resource: { number: 1 }, repository: { id: 44, name: 'example/unseen' }, url: 'https://github.com/example/unseen/pull/1' })
  const repository = (overrides: Record<string, unknown>) => ({
    id: 42, full_name: 'example/project', private: false, visibility: 'public', html_url: 'https://github.com/example/project',
    description: 'Old description', language: 'TypeScript', topics: ['timeline'], stargazers_count: 3, owner: { login: 'example' }, ...overrides,
  })
  store.update({ events: [event, renamed, other, unseen], captures: [
    capture([], repository({}), { identity: '/repos/example/project', kind: 'detail', capturedAt: '2026-11-30T13:00:00Z' }),
    capture([], repository({ full_name: 'example/renamed', html_url: 'https://github.com/example/renamed', description: '', topics: [], stargazers_count: 1234, language: null }), { identity: '/repos/example/renamed', kind: 'detail', capturedAt: '2026-12-01T13:00:00Z', day: '2026-12-01' }),
    capture([], repository({ id: 43, full_name: 'example/gone', html_url: 'https://github.com/example/gone' }), { identity: '/repos/example/gone', kind: 'detail', capturedAt: '2026-11-30T13:00:00Z' }),
  ] })
  const manifestPath = join(store.root, 'manifest.json')
  const raw = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const { repositoryHash } = await import('../../scripts/timeline/context')
  raw.context = { pending: [], unavailable: {}, repositories: { [repositoryHash({ id: 43, name: 'example/gone' })]: '2026-12-01T00:00:00Z' } }
  writeFileSync(manifestPath, JSON.stringify(raw, null, 2) + '\n')

  store.prepare(target)

  const file = read(target, 'repositories.json')
  expect(file).toEqual({ version: 2, repositories: [
    { id: 43, names: ['example/gone'], unavailable: true },
    {
      id: 42, names: ['example/project', 'example/renamed'], fullName: 'example/renamed', description: null, language: null,
      topics: [], stars: 1234, collectedAt: '2026-12-01T13:00:00Z', url: 'https://github.com/example/renamed',
    },
    { id: 44, names: ['example/unseen'], unavailable: true },
  ] })
  expect(readFileSync(join(target, 'repositories.json'), 'utf8')).not.toContain('owner')
})

it('removes an event detail and an otherwise unreferenced repository from public files and analysis output while keeping originals', () => {
  const { root, store, target } = temporaryStore()
  const kept = opening()
  const removed = opening({ id: 'repo:43:pr_opened:1', resource: { number: 1 }, repository: { id: 43, name: 'example/other' }, url: 'https://github.com/example/other/pull/1', sourceRefs: [{ source: 'rest-search', id: 'pr_opened:other:1' }] })
  store.update({ events: [kept, removed], captures: [
    capture([kept], { number: 7, user: renan, body: 'Kept text' }),
    capture([removed], { number: 1, user: renan, body: 'Removed text', repository_url: 'https://api.github.com/repos/example/other' }),
  ] })
  store.prepare(target)
  expect(JSON.stringify(details(target))).toContain('Removed text')
  const objects = () => readdirSync(join(root, 'timeline-data/source-objects')).length
  const before = objects()

  store.remove(removed.id)
  store.prepare(target)

  expect(details(target).map(detail => detail.id)).toEqual([kept.id])
  expect(read(target, 'repositories.json').repositories.map((entry: { names: string[] }) => entry.names)).toEqual([['example/project']])
  const exported = JSON.stringify(store.export({ from: '2026-11-01', to: '2026-11-30' }))
  expect(exported).toContain('Kept text')
  expect(exported).not.toContain('Removed text')
  expect(objects()).toBe(before)
})

it('drops pending detail and repository work that no active event references after a removal, keeping the rest', () => {
  const { store } = temporaryStore()
  const removed = opening({ id: 'repo:43:pr_opened:1', resource: { number: 1 }, repository: { id: 43, name: 'example/other' }, url: 'https://github.com/example/other/pull/1', sourceRefs: [{ source: 'rest-search', id: 'pr_opened:other:1' }] })
  const kept = opening()
  const recorded = store.update({ events: [removed, kept], context: {
    pending: [logicalHash(removed.id), logicalHash(kept.id)],
    pendingRepositories: [repositoryHash(removed.repository), repositoryHash(kept.repository)],
  } })
  expect(recorded.manifest.context?.pending).toEqual(expect.arrayContaining([logicalHash(removed.id), logicalHash(kept.id)]))
  expect(recorded.manifest.context?.pending).toHaveLength(2)
  expect(recorded.manifest.context?.pendingRepositories).toEqual(expect.arrayContaining([repositoryHash(removed.repository), repositoryHash(kept.repository)]))
  expect(recorded.manifest.context?.pendingRepositories).toHaveLength(2)

  const snapshot = store.remove(removed.id)

  expect(snapshot.manifest.context?.pending).toEqual([logicalHash(kept.id)])
  expect(snapshot.manifest.context?.pendingRepositories).toEqual([repositoryHash(kept.repository)])
  expect(store.recover().manifest.context?.pending).toEqual([logicalHash(kept.id)])
  expect(store.recover().manifest.context?.pendingRepositories).toEqual([repositoryHash(kept.repository)])
})

it('rebuilds deterministic version 2 files and rejects altered, deleted and extra detail or repository files', () => {
  const { store, target } = temporaryStore()
  const event = opening()
  store.update({ events: [event], captures: [capture([event], { number: 7, user: renan, body: 'Text' })] })
  store.rebuild()
  store.prepare(target)
  const snapshot = (directory: string) => Object.fromEntries(['manifest.json', '2026/2026-11.json', 'details/2026/2026-11.json', 'repositories.json']
    .map(file => [file, readFileSync(join(directory, file), 'utf8')]))
  const first = snapshot(target)
  store.rebuild()
  store.prepare(target)
  expect(snapshot(target)).toEqual(first)

  const detailPath = join(target, 'details/2026/2026-11.json')
  writeFileSync(detailPath, first['details/2026/2026-11.json'].replace('Text', 'Fake'))
  expect(() => store.validatePublic(target)).toThrow(/differs/)
  rmSync(detailPath)
  expect(() => store.validatePublic(target)).toThrow()
  store.prepare(target)
  writeFileSync(join(target, 'details/2026/2026-10.json'), '{}')
  expect(() => store.validatePublic(target)).toThrow(/Unexpected/)
  store.prepare(target)
  writeFileSync(join(target, 'repositories.json'), first['repositories.json'].replace('example/project', 'example/forged'))
  expect(() => store.validatePublic(target)).toThrow(/differs/)
  store.prepare(target)
  expect(store.validatePublic(target)).toMatch(/^[a-f0-9]{64}$/)
})

it('applies the display window to detail files and repository references', () => {
  const { store, target } = temporaryStore()
  const october = opening({ id: 'repo:43:pr_opened:1', resource: { number: 1 }, repository: { id: 43, name: 'example/old' }, url: 'https://github.com/example/old/pull/1', timestamp: '2026-10-15T12:00:00Z', localDate: '2026-10-15' })
  const november = opening()
  store.update({ events: [october, november], captures: [
    capture([october], { number: 1, user: renan, body: 'October text' }),
    capture([november], { number: 7, user: renan, body: 'November text' }),
  ] })
  store.update({ window: { from: '2026-11-01', through: '2026-12-19' } })

  store.prepare(target)

  const manifest = read(target, 'manifest.json')
  expect(manifest.months.map((entry: { month: string; details?: unknown }) => [entry.month, !!entry.details])).toEqual([['2026-11', true]])
  expect(existsSync(join(target, 'details/2026/2026-10.json'))).toBe(false)
  expect(read(target, 'repositories.json').repositories.map((entry: { names: string[] }) => entry.names[0])).toEqual(['example/project'])
})

it('publishes only displayed fields in detail and repository files', () => {
  const { store, target } = temporaryStore()
  const event = opening()
  store.update({ events: [event], captures: [
    capture([event], { number: 7, user: renan, body: 'Text', title: 'Secret title copy', node_id: 'X', head: { sha: 'c'.repeat(40) } }),
    capture([], { id: 42, full_name: 'example/project', private: false, html_url: 'https://github.com/example/project', description: 'D', language: 'Go', topics: ['a'], stargazers_count: 1, node_id: 'Y', owner: { login: 'example' } }, { identity: '/repos/example/project', kind: 'detail' }),
  ] })

  store.prepare(target)

  expect(details(target).map(detail => Object.keys(detail).sort())).toEqual([['capturedAt', 'id', 'kind', 'text']])
  const [repository] = read(target, 'repositories.json').repositories
  expect(Object.keys(repository).sort()).toEqual(['collectedAt', 'description', 'fullName', 'id', 'language', 'names', 'stars', 'topics', 'url'])
  for (const file of ['details/2026/2026-11.json', 'repositories.json']) {
    expect(readFileSync(join(target, file), 'utf8')).not.toMatch(/node_id|owner|Secret title copy/)
  }
})

type Call = { path: string; authenticated: boolean }
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })
const publicRepo = (id: number, name: string, extra: Record<string, unknown> = {}) => ({
  id, full_name: name, private: false, visibility: 'public', html_url: 'https://github.com/' + name,
  description: 'About ' + name, language: 'TypeScript', topics: ['demo'], stargazers_count: id, ...extra,
})

function backfillFixture() {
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

function fakeClient(responses: Record<string, unknown>, calls: Call[], options: { limitAt?: number; statuses?: Record<string, number> } = {}) {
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

function tree(directory: string): Record<string, string> {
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

type SyncState = { feed: unknown[]; pr: Record<string, unknown>; prStatus?: number; lanesStatus?: number; feedExhausted?: boolean; repoStatus?: number }
function syncClient(state: SyncState, calls: Call[]) {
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
const pullRequest = { number: 7, title: 'Seed improvement', html_url: 'https://github.com/example/project/pull/7' }
const openedEvent = { id: '2001', type: 'PullRequestEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-12-19T15:00:00Z', payload: { action: 'opened', number: 7, pull_request: pullRequest } }

it('captures a new PR description during synchronization and keeps it frozen after a later edit while refreshing repository metadata', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const { store, target } = temporaryStore(() => new Date().toISOString())
    const fullPr = { ...pullRequest, user: renan, created_at: '2026-12-19T15:00:00Z', merged_at: '2026-12-20T15:00:00Z', merged_by: renan, merged: true }
    const state = { feed: [openedEvent], pr: { ...fullPr, body: 'Original description' } }
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
    const first = await synchronize(store, syncClient(state, []), 'recent', {}, Date.now())
    expect(first.failed).toBe(false)
    expect(first.context).toMatchObject({ captured: 1, pending: 0, repositories: { refreshed: 1 } })

    const merged = { id: '2002', type: 'PullRequestEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-12-20T15:00:00Z', payload: { action: 'closed', number: 7, pull_request: { ...pullRequest, merged: true } } }
    state.feed = [merged, openedEvent]
    state.pr = { ...fullPr, body: 'Edited description' }
    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'))
    const calls: Call[] = []
    const second = await synchronize(store, syncClient(state, calls), 'recent', {}, Date.now())

    expect(second.failed).toBe(false)
    expect(second.snapshot.events.map(event => event.type).sort()).toEqual(['pr_merged', 'pr_opened'])
    store.prepare(target)
    expect(details(target, '2026-12').map(detail => [detail.id, detail.text, detail.capturedAt])).toEqual([
      ['repo:42:pr_merged:7', 'Original description', '2026-12-20T12:00:00.000Z'],
      ['repo:42:pr_opened:7', 'Original description', '2026-12-20T12:00:00.000Z'],
    ])
    expect(read(target, 'repositories.json').repositories[0].collectedAt).toBe('2026-12-21T12:00:00.000Z')
  } finally { vi.useRealTimers() }
})

it('records a transient detail failure as pending without changing synchronization status, then retries it and never selects untouched legacy events', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const { store, target } = temporaryStore(() => new Date().toISOString())
    const legacy = opening({ id: 'repo:42:issue_opened:3', type: 'issue_opened', resource: { number: 3 }, url: 'https://github.com/example/project/issues/3', timestamp: '2026-11-29T10:00:00Z', localDate: '2026-11-29' })
    store.update({ events: [legacy] })
    const state = { feed: [openedEvent], pr: { ...pullRequest, user: renan, body: 'Description' }, prStatus: 500 }
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
    const calls: Call[] = []
    const first = await synchronize(store, syncClient(state, calls), 'recent', {}, Date.now())

    expect(first.failed).toBe(false)
    expect(first.snapshot.events.map(event => event.id)).toContain('repo:42:pr_opened:7')
    expect(first.context).toMatchObject({ captured: 0, pending: 1 })
    expect(first.snapshot.manifest.context?.pending).toHaveLength(1)
    expect(calls.some(call => call.path.endsWith('/issues/3'))).toBe(false)

    delete (state as { prStatus?: number }).prStatus
    vi.setSystemTime(new Date('2026-12-20T18:00:00Z'))
    const second = await synchronize(store, syncClient(state, []), 'recent', {}, Date.now())
    expect(second.context).toMatchObject({ captured: 1, pending: 0 })
    expect(second.snapshot.manifest.context?.pending).toEqual([])
    store.prepare(target)
    expect(details(target, '2026-12').map(detail => detail.text)).toEqual(['Description'])
  } finally { vi.useRealTimers() }
})

// A branch creation has no detail, so only a pending repository can bring its repository back into context capture.
const branchEvent = { id: '2003', type: 'CreateEvent', actor: renan, repo: { id: 42, name: 'example/project' }, created_at: '2026-12-19T15:00:00Z', payload: { ref_type: 'branch', ref: 'feature' } }

it('records a failed repository refresh as pending and retries it in a later synchronization that settles no day', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const { store, target } = temporaryStore(() => new Date().toISOString())
    const state: SyncState = { feed: [branchEvent], pr: { ...pullRequest, user: renan, body: 'Description' }, repoStatus: 500 }
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
    const first = await synchronize(store, syncClient(state, []), 'recent', {}, Date.now())

    expect(first.failed).toBe(false)
    expect(first.snapshot.events.map(event => event.type)).toEqual(['ref_created'])
    expect(first.context?.repositories.pending).toBe(1)
    expect(first.snapshot.manifest.context?.pendingRepositories).toHaveLength(1)

    delete state.repoStatus
    state.lanesStatus = 500
    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'))
    const calls: Call[] = []
    const second = await synchronize(store, syncClient(state, calls), 'recent', {}, Date.now())

    expect(second.failed).toBe(true)
    expect(calls.map(call => call.path)).toContain('/repos/example/project')
    expect(second.context?.repositories.refreshed).toBe(1)
    expect(second.snapshot.manifest.context).not.toHaveProperty('pendingRepositories')
    store.prepare(target)
    expect(read(target, 'repositories.json').repositories[0].collectedAt).toBe('2026-12-21T12:00:00.000Z')
  } finally { vi.useRealTimers() }
})

it('records a repository the rate limit kept from being refreshed as pending without requesting it', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const { store } = temporaryStore(() => new Date().toISOString())
    const state: SyncState = { feed: [branchEvent], pr: { ...pullRequest, user: renan, body: 'Description' }, feedExhausted: true }
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
    const calls: Call[] = []
    const result = await synchronize(store, syncClient(state, calls), 'recent', {}, Date.now())

    expect(result.snapshot.events.map(event => event.type)).toEqual(['ref_created'])
    expect(calls.some(call => call.path.startsWith('/repos/'))).toBe(false)
    expect(result.snapshot.manifest.context?.pendingRepositories).toHaveLength(1)
  } finally { vi.useRealTimers() }
})

it('clears a pending repository once it is established unavailable and publishes the unavailable card', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const { store, target } = temporaryStore(() => new Date().toISOString())
    const state: SyncState = { feed: [branchEvent], pr: { ...pullRequest, user: renan, body: 'Description' }, repoStatus: 500 }
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
    await synchronize(store, syncClient(state, []), 'recent', {}, Date.now())

    state.repoStatus = 404
    state.lanesStatus = 500
    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'))
    const second = await synchronize(store, syncClient(state, []), 'recent', {}, Date.now())

    expect(second.failed).toBe(true)
    expect(second.context?.repositories.unavailable).toBe(1)
    expect(second.snapshot.manifest.context).not.toHaveProperty('pendingRepositories')
    expect(Object.values(second.snapshot.manifest.context?.repositories ?? {})).toEqual(['2026-12-21T12:00:00.000Z'])
    store.prepare(target)
    expect(read(target, 'repositories.json').repositories).toEqual([
      expect.objectContaining({ unavailable: true }),
    ])
  } finally { vi.useRealTimers() }
})
