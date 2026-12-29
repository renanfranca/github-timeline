import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { repositoryHash } from '../../scripts/timeline/repository-identity'
import type { TimelineEvent } from '../../src/timeline/events'
import { action, observation, project } from '../fixtures/context-activity'
import { publicRepo } from '../fixtures/context-github-fakes'
import { contextStores, read } from '../fixtures/context-store'

const temporaryStore = contextStores()
const gone: TimelineEvent['repository'] = { id: 43, name: 'example/gone' }
const unseen: TimelineEvent['repository'] = { id: 44, name: 'example/unseen' }
const renamed: TimelineEvent['repository'] = { id: 42, name: 'example/renamed' }

function publishedCards() {
  const { store, target } = temporaryStore()
  const events = [gone, project, renamed, unseen].map((repository, index) => ({
    ...action('pr_opened', { number: index + 1 }, repository),
    timestamp: `2026-11-30T1${5 - index}:00:00Z`,
  }))
  const seen = (record: Record<string, unknown>, time: string) =>
    observation(
      { owner: { login: 'example' }, ...record },
      { identity: '/repos/' + record.full_name, capturedAt: time },
    )
  const latest = publicRepo(42, renamed.name, {
    description: '',
    topics: [],
    stargazers_count: 1234,
    language: null,
  })
  store.update({
    events,
    captures: [
      seen(publicRepo(42, project.name), '2026-11-30T13:00:00Z'),
      seen(latest, '2026-12-01T13:00:00Z'),
      seen(publicRepo(43, gone.name), '2026-11-30T13:00:00Z'),
    ],
  })
  // The repository was seen before it became unavailable.
  const unavailable = { [repositoryHash(gone)]: '2026-12-01T00:00:00Z' }
  store.update({ context: { repositories: unavailable } })
  store.prepare(target)
  return target
}

it('describes each repository once, by its latest record, or as unavailable', () => {
  const target = publishedCards()

  expect(read(target, 'repositories.json')).toEqual({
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
  const text = readFileSync(join(target, 'repositories.json'), 'utf8')
  expect(text).not.toContain('owner')
})
