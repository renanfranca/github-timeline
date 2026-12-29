import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { logicalHash } from '../../scripts/timeline/known-events'
import { repositoryHash } from '../../scripts/timeline/repository-identity'
import { opening } from '../fixtures/activity'
import { capture, contextStores, details, read, renan } from '../fixtures/context-store'

const temporaryStore = contextStores()
const kept = opening()
const removed = opening({
  id: 'repo:43:pr_opened:1',
  resource: { number: 1 },
  repository: { id: 43, name: 'example/other' },
  url: 'https://github.com/example/other/pull/1',
  sourceRefs: [{ source: 'rest-search', id: 'pr_opened:other:1' }],
})

function publishedTexts() {
  const { store, target } = temporaryStore()
  const own = { number: 7, user: renan, body: 'Kept text' }
  const other = {
    number: 1,
    user: renan,
    body: 'Removed text',
    repository_url: 'https://api.github.com/repos/example/other',
  }
  store.update({
    events: [kept, removed],
    captures: [capture([kept], own), capture([removed], other)],
  })
  store.prepare(target)
  const published = JSON.stringify(details(target))
  const objects = () => readdirSync(join(store.root, 'source-objects')).length
  return { store, target, published, objects }
}

it('removes the text and the repository of a removed action from the public files', () => {
  const { store, target, published } = publishedTexts()

  store.remove(removed.id)
  store.prepare(target)

  expect(published).toContain('Removed text')
  expect(details(target).map((detail) => detail.id)).toEqual([kept.id])
  const { repositories } = read(target, 'repositories.json')
  expect(repositories).toMatchObject([{ names: ['example/project'] }])
  expect(repositories).toHaveLength(1)
})

it('stops exporting the text of a removed action but keeps its original', () => {
  const { store, objects } = publishedTexts()
  const before = objects()

  store.remove(removed.id)

  const exported = JSON.stringify(store.export({ from: '2026-11-01', to: '2026-11-30' }))
  expect(exported).toContain('Kept text')
  expect(exported).not.toContain('Removed text')
  expect(objects()).toBe(before)
})

it('drops pending work that no active action references after a removal, keeping the rest', () => {
  const { store } = temporaryStore()
  const hashes = [removed, kept].map((event) => logicalHash(event.id)).sort()
  const places = [removed, kept].map((event) => repositoryHash(event.repository)).sort()
  const recorded = store.update({
    events: [removed, kept],
    context: { pending: hashes, pendingRepositories: places },
  })

  const { manifest } = store.remove(removed.id)

  const rest = {
    pending: [logicalHash(kept.id)],
    pendingRepositories: [repositoryHash(kept.repository)],
  }
  expect(recorded.manifest.context).toMatchObject({
    pending: hashes,
    pendingRepositories: places,
  })
  expect(manifest.context).toMatchObject(rest)
  expect(store.recover().manifest.context).toMatchObject(rest)
})
