import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { repositoryHash } from '../../scripts/timeline/repository-identity'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'
import { publicRepo } from '../fixtures/context-github-fakes'
import { capture, contextStores, read } from '../fixtures/context-store'

const temporaryStore = contextStores()

it('groups provisional repositories by unique id match, keeps solo provisional entries, and splits ambiguous names', () => {
  const { store, target } = temporaryStore()
  const pr = (id: string, name: string, number: number, repoId?: number) =>
    opening({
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
      capture([], publicRepo(42, 'example/project'), {
        identity: '/repos/example/project',
        kind: 'detail',
      }),
      capture([], publicRepo(55, 'example/solo'), {
        identity: '/repos/example/solo',
        kind: 'detail',
      }),
    ],
  })

  store.prepare(target)

  const repos = read(target, 'repositories.json').repositories as Array<{
    id?: number
    names: string[]
    fullName?: string
    unavailable?: true
  }>
  expect(repos).toEqual([
    expect.objectContaining({
      id: 42,
      names: ['example/Project', 'example/project'],
      fullName: 'example/project',
    }),
    { names: ['example/shared'], unavailable: true },
    { id: 60, names: ['example/shared'], unavailable: true },
    { id: 61, names: ['example/shared'], unavailable: true },
    expect.objectContaining({ names: ['example/Solo'], fullName: 'example/solo' }),
  ])
  expect(repos.find((entry) => entry.names[0] === 'example/Solo')).not.toHaveProperty(
    'id',
  )
})

it('recovers a repository from unavailable when a newer valid observation exists, rejects invalid records, and sanitizes metadata', () => {
  const { store, target } = temporaryStore()
  const event = opening()
  const overlongDescription = 'd'.repeat(5100)
  store.update({
    events: [event],
    captures: [
      capture([], publicRepo(42, 'example/project', { description: 'Too old' }), {
        identity: '/repos/example/project',
        kind: 'detail',
        capturedAt: '2026-11-30T09:00:00Z',
      }),
      capture(
        [],
        publicRepo(42, 'example/project', {
          description: overlongDescription,
          language: '   ',
          topics: ['valid', '', 'x'.repeat(201), 123],
          stargazers_count: -5,
        }),
        {
          identity: '/repos/example/project',
          kind: 'detail',
          capturedAt: '2026-12-01T12:00:00Z',
          day: '2026-12-01',
        },
      ),
      capture([], publicRepo(42, 'example/project', { visibility: 'internal' }), {
        identity: '/repos/example/project',
        kind: 'detail',
        capturedAt: '2026-12-02T00:00:00Z',
        day: '2026-12-02',
      }),
      capture(
        [],
        publicRepo(42, 'example/project', { html_url: 'https://evil.example/project' }),
        {
          identity: '/repos/example/project',
          kind: 'detail',
          capturedAt: '2026-12-02T01:00:00Z',
          day: '2026-12-02',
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
      [repositoryHash({ id: 42, name: 'example/project' })]: '2026-11-30T10:00:00Z',
    },
  }
  writeFileSync(manifestPath, JSON.stringify(raw, null, 2) + '\n')

  store.prepare(target)

  expect(read(target, 'repositories.json').repositories).toEqual([
    {
      id: 42,
      names: ['example/project'],
      fullName: 'example/project',
      description: overlongDescription.slice(0, 5000),
      language: null,
      topics: ['valid'],
      stars: 0,
      collectedAt: '2026-12-01T12:00:00Z',
      url: 'https://github.com/example/project',
    },
  ])
})
