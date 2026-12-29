import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { opening } from '../fixtures/activity'
import { observation } from '../fixtures/context-activity'
import { capture, contextStores, details, read, renan } from '../fixtures/context-store'

const temporaryStore = contextStores()
const detailFile = 'details/2026/2026-11.json'
const event = opening()

function publishedText(record: Record<string, unknown> = {}) {
  const fixture = temporaryStore()
  const { store, target } = fixture
  const described = { number: 7, user: renan, body: 'Text', ...record }
  store.update({ events: [event], captures: [capture([event], described)] })
  store.rebuild()
  store.prepare(target)
  const text = (file: string) => readFileSync(join(target, file), 'utf8')
  const change = (file: string, from: string, to: string) =>
    writeFileSync(join(target, file), text(file).replace(from, to))
  return { ...fixture, text, change }
}

it('publishes the same bytes after rebuilding', () => {
  const { store, target, text } = publishedText()
  const files = ['manifest.json', '2026/2026-11.json', detailFile, 'repositories.json']
  const first = files.map(text)

  store.rebuild()
  store.prepare(target)

  expect(files.map(text)).toEqual(first)
  expect(store.validatePublic(target)).toMatch(/^[a-f0-9]{64}$/)
})

it.each([
  ['text', detailFile, 'Text', 'Fake'],
  ['repository', 'repositories.json', 'example/project', 'example/forged'],
])('rejects an altered %s until it is published again', (_, file, from, to) => {
  const { store, target, change } = publishedText()
  change(file, from, to)

  expect(() => store.validatePublic(target)).toThrow(/differs/)
  store.prepare(target)
  expect(store.validatePublic(target)).toMatch(/^[a-f0-9]{64}$/)
})

it('rejects a deleted text file and one that nothing mentions', () => {
  const { store, target } = publishedText()

  rmSync(join(target, detailFile))
  expect(() => store.validatePublic(target)).toThrow()

  store.prepare(target)
  writeFileSync(join(target, 'details/2026/2026-10.json'), '{}')
  expect(() => store.validatePublic(target)).toThrow(/Unexpected/)
})

it('applies the display window to detail files and repository references', () => {
  const { store, target } = publishedText()
  const october = opening({
    id: 'repo:43:pr_opened:1',
    resource: { number: 1 },
    repository: { id: 43, name: 'example/old' },
    url: 'https://github.com/example/old/pull/1',
    timestamp: '2026-10-15T12:00:00Z',
    localDate: '2026-10-15',
  })
  const older = capture([october], { number: 1, user: renan, body: 'October text' })
  store.update({ events: [october], captures: [older] })
  store.update({ window: { from: '2026-11-01', through: '2026-12-19' } })

  store.prepare(target)

  const { months } = read(target, 'manifest.json')
  expect(months).toMatchObject([{ month: '2026-11', details: { count: 1 } }])
  expect(existsSync(join(target, 'details/2026/2026-10.json'))).toBe(false)
  const { repositories } = read(target, 'repositories.json')
  expect(repositories).toMatchObject([{ names: ['example/project'] }])
})

it('publishes only the displayed fields of a text and of a repository', () => {
  const { store, target, text } = publishedText({
    title: 'Secret title copy',
    node_id: 'X',
    head: { sha: 'c'.repeat(40) },
  })
  const extra = { node_id: 'Y', owner: { login: 'example' } }
  store.update({ captures: [observation(extra)] })

  store.prepare(target)

  expect(details(target).map((detail) => Object.keys(detail).sort())).toEqual([
    ['capturedAt', 'id', 'kind', 'text'],
  ])
  const [repository] = read(target, 'repositories.json').repositories
  expect(Object.keys(repository).sort()).toEqual([
    'collectedAt',
    'description',
    'fullName',
    'id',
    'language',
    'names',
    'stars',
    'topics',
    'url',
  ])
  expect(text(detailFile) + text('repositories.json')).not.toMatch(
    /node_id|owner|Secret title copy/,
  )
})
