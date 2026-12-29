import { expect, it } from 'vitest'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { opening } from '../fixtures/activity'
import { capture, contextStores, details, read, renan } from '../fixtures/context-store'

const temporaryStore = contextStores()

it('rebuilds deterministic version 2 files and rejects altered, deleted and extra detail or repository files', () => {
  const { store, target } = temporaryStore()
  const event = opening()
  store.update({
    events: [event],
    captures: [capture([event], { number: 7, user: renan, body: 'Text' })],
  })
  store.rebuild()
  store.prepare(target)
  const snapshot = (directory: string) =>
    Object.fromEntries(
      [
        'manifest.json',
        '2026/2026-11.json',
        'details/2026/2026-11.json',
        'repositories.json',
      ].map((file) => [file, readFileSync(join(directory, file), 'utf8')]),
    )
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
  writeFileSync(
    join(target, 'repositories.json'),
    first['repositories.json'].replace('example/project', 'example/forged'),
  )
  expect(() => store.validatePublic(target)).toThrow(/differs/)
  store.prepare(target)
  expect(store.validatePublic(target)).toMatch(/^[a-f0-9]{64}$/)
})

it('applies the display window to detail files and repository references', () => {
  const { store, target } = temporaryStore()
  const october = opening({
    id: 'repo:43:pr_opened:1',
    resource: { number: 1 },
    repository: { id: 43, name: 'example/old' },
    url: 'https://github.com/example/old/pull/1',
    timestamp: '2026-10-15T12:00:00Z',
    localDate: '2026-10-15',
  })
  const november = opening()
  store.update({
    events: [october, november],
    captures: [
      capture([october], { number: 1, user: renan, body: 'October text' }),
      capture([november], { number: 7, user: renan, body: 'November text' }),
    ],
  })
  store.update({ window: { from: '2026-11-01', through: '2026-12-19' } })

  store.prepare(target)

  const manifest = read(target, 'manifest.json')
  expect(
    manifest.months.map((entry: { month: string; details?: unknown }) => [
      entry.month,
      !!entry.details,
    ]),
  ).toEqual([['2026-11', true]])
  expect(existsSync(join(target, 'details/2026/2026-10.json'))).toBe(false)
  expect(
    read(target, 'repositories.json').repositories.map(
      (entry: { names: string[] }) => entry.names[0],
    ),
  ).toEqual(['example/project'])
})

it('publishes only displayed fields in detail and repository files', () => {
  const { store, target } = temporaryStore()
  const event = opening()
  store.update({
    events: [event],
    captures: [
      capture([event], {
        number: 7,
        user: renan,
        body: 'Text',
        title: 'Secret title copy',
        node_id: 'X',
        head: { sha: 'c'.repeat(40) },
      }),
      capture(
        [],
        {
          id: 42,
          full_name: 'example/project',
          private: false,
          html_url: 'https://github.com/example/project',
          description: 'D',
          language: 'Go',
          topics: ['a'],
          stargazers_count: 1,
          node_id: 'Y',
          owner: { login: 'example' },
        },
        { identity: '/repos/example/project', kind: 'detail' },
      ),
    ],
  })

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
  for (const file of ['details/2026/2026-11.json', 'repositories.json']) {
    expect(readFileSync(join(target, file), 'utf8')).not.toMatch(
      /node_id|owner|Secret title copy/,
    )
  }
})
