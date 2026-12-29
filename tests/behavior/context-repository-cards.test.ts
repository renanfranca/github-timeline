import { expect, it } from 'vitest'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { repositoryHash } from '../../scripts/timeline/repository-identity'
import { logicalHash } from '../../scripts/timeline/known-events'
import { opening } from '../fixtures/activity'
import { capture, contextStores, details, read, renan } from '../fixtures/context-store'

const temporaryStore = contextStores()

it('publishes the latest public repository observation, the unavailable form, and one entry across a rename', async () => {
  const { store, target } = temporaryStore()
  const event = opening()
  const renamed = opening({
    id: 'repo:42:pr_opened:9',
    resource: { number: 9 },
    repository: { id: 42, name: 'example/renamed' },
    url: 'https://github.com/example/renamed/pull/9',
    timestamp: '2026-11-30T14:00:00Z',
  })
  const other = opening({
    id: 'repo:43:pr_opened:1',
    resource: { number: 1 },
    repository: { id: 43, name: 'example/gone' },
    url: 'https://github.com/example/gone/pull/1',
  })
  const unseen = opening({
    id: 'repo:44:pr_opened:1',
    resource: { number: 1 },
    repository: { id: 44, name: 'example/unseen' },
    url: 'https://github.com/example/unseen/pull/1',
  })
  const repository = (overrides: Record<string, unknown>) => ({
    id: 42,
    full_name: 'example/project',
    private: false,
    visibility: 'public',
    html_url: 'https://github.com/example/project',
    description: 'Old description',
    language: 'TypeScript',
    topics: ['timeline'],
    stargazers_count: 3,
    owner: { login: 'example' },
    ...overrides,
  })
  store.update({
    events: [event, renamed, other, unseen],
    captures: [
      capture([], repository({}), {
        identity: '/repos/example/project',
        kind: 'detail',
        capturedAt: '2026-11-30T13:00:00Z',
      }),
      capture(
        [],
        repository({
          full_name: 'example/renamed',
          html_url: 'https://github.com/example/renamed',
          description: '',
          topics: [],
          stargazers_count: 1234,
          language: null,
        }),
        {
          identity: '/repos/example/renamed',
          kind: 'detail',
          capturedAt: '2026-12-01T13:00:00Z',
          day: '2026-12-01',
        },
      ),
      capture(
        [],
        repository({
          id: 43,
          full_name: 'example/gone',
          html_url: 'https://github.com/example/gone',
        }),
        {
          identity: '/repos/example/gone',
          kind: 'detail',
          capturedAt: '2026-11-30T13:00:00Z',
        },
      ),
    ],
  })
  const manifestPath = join(store.root, 'manifest.json')
  const raw = JSON.parse(readFileSync(manifestPath, 'utf8'))
  raw.context = {
    pending: [],
    unavailable: {},
    repositories: {
      [repositoryHash({ id: 43, name: 'example/gone' })]: '2026-12-01T00:00:00Z',
    },
  }
  writeFileSync(manifestPath, JSON.stringify(raw, null, 2) + '\n')

  store.prepare(target)

  const file = read(target, 'repositories.json')
  expect(file).toEqual({
    version: 2,
    repositories: [
      { id: 43, names: ['example/gone'], unavailable: true },
      {
        id: 42,
        names: ['example/project', 'example/renamed'],
        fullName: 'example/renamed',
        description: null,
        language: null,
        topics: [],
        stars: 1234,
        collectedAt: '2026-12-01T13:00:00Z',
        url: 'https://github.com/example/renamed',
      },
      { id: 44, names: ['example/unseen'], unavailable: true },
    ],
  })
  expect(readFileSync(join(target, 'repositories.json'), 'utf8')).not.toContain('owner')
})

it('removes an event detail and an otherwise unreferenced repository from public files and analysis output while keeping originals', () => {
  const { root, store, target } = temporaryStore()
  const kept = opening()
  const removed = opening({
    id: 'repo:43:pr_opened:1',
    resource: { number: 1 },
    repository: { id: 43, name: 'example/other' },
    url: 'https://github.com/example/other/pull/1',
    sourceRefs: [{ source: 'rest-search', id: 'pr_opened:other:1' }],
  })
  store.update({
    events: [kept, removed],
    captures: [
      capture([kept], { number: 7, user: renan, body: 'Kept text' }),
      capture([removed], {
        number: 1,
        user: renan,
        body: 'Removed text',
        repository_url: 'https://api.github.com/repos/example/other',
      }),
    ],
  })
  store.prepare(target)
  expect(JSON.stringify(details(target))).toContain('Removed text')
  const objects = () => readdirSync(join(root, 'timeline-data/source-objects')).length
  const before = objects()

  store.remove(removed.id)
  store.prepare(target)

  expect(details(target).map((detail) => detail.id)).toEqual([kept.id])
  expect(
    read(target, 'repositories.json').repositories.map(
      (entry: { names: string[] }) => entry.names,
    ),
  ).toEqual([['example/project']])
  const exported = JSON.stringify(store.export({ from: '2026-11-01', to: '2026-11-30' }))
  expect(exported).toContain('Kept text')
  expect(exported).not.toContain('Removed text')
  expect(objects()).toBe(before)
})

it('drops pending detail and repository work that no active event references after a removal, keeping the rest', () => {
  const { store } = temporaryStore()
  const removed = opening({
    id: 'repo:43:pr_opened:1',
    resource: { number: 1 },
    repository: { id: 43, name: 'example/other' },
    url: 'https://github.com/example/other/pull/1',
    sourceRefs: [{ source: 'rest-search', id: 'pr_opened:other:1' }],
  })
  const kept = opening()
  const recorded = store.update({
    events: [removed, kept],
    context: {
      pending: [logicalHash(removed.id), logicalHash(kept.id)],
      pendingRepositories: [
        repositoryHash(removed.repository),
        repositoryHash(kept.repository),
      ],
    },
  })
  expect(recorded.manifest.context?.pending).toEqual(
    expect.arrayContaining([logicalHash(removed.id), logicalHash(kept.id)]),
  )
  expect(recorded.manifest.context?.pending).toHaveLength(2)
  expect(recorded.manifest.context?.pendingRepositories).toEqual(
    expect.arrayContaining([
      repositoryHash(removed.repository),
      repositoryHash(kept.repository),
    ]),
  )
  expect(recorded.manifest.context?.pendingRepositories).toHaveLength(2)

  const snapshot = store.remove(removed.id)

  expect(snapshot.manifest.context?.pending).toEqual([logicalHash(kept.id)])
  expect(snapshot.manifest.context?.pendingRepositories).toEqual([
    repositoryHash(kept.repository),
  ])
  expect(store.recover().manifest.context?.pending).toEqual([logicalHash(kept.id)])
  expect(store.recover().manifest.context?.pendingRepositories).toEqual([
    repositoryHash(kept.repository),
  ])
})
