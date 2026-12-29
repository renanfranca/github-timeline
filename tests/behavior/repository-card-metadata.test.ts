import { createHash } from 'node:crypto'

import { expect, it } from 'vitest'

import { repositoryHash } from '../../scripts/timeline/repository-identity'
import { action, observation, project } from '../fixtures/context-activity'
import { publicRepo } from '../fixtures/context-github-fakes'
import { contextStores, read } from '../fixtures/context-store'

const temporaryStore = contextStores()
type Fixture = ReturnType<typeof temporaryStore>
type Update = Parameters<Fixture['store']['update']>[0]
type Cards = Record<string, unknown>[]
type Repository = typeof project

function cards(repositories: Repository[], update: Update = {}): Cards {
  const { store, target } = temporaryStore()
  const events = repositories.map((repository, index) => {
    const time = new Date(Date.parse('2026-11-30T18:00:00Z') - index * 60_000)
    const event = action('issue_opened', { number: index + 1 }, repository)
    return { ...event, timestamp: time.toISOString() }
  })
  store.update({ events, ...update })
  store.prepare(target)
  return (read(target, 'repositories.json') as { repositories: Cards }).repositories
}

function observed(record: Record<string, unknown>): Cards[number] {
  return cards([project], { captures: [observation(record)] })[0]
}

it.each<[string, Record<string, unknown>]>([
  ['another number', { id: 43 }],
  ['a number that is text', { id: '42' }],
  [
    'a name that is not a repository',
    { full_name: 'x', html_url: 'https://github.com/x' },
  ],
  ['no public mark', { private: undefined }],
  ['an unknown visibility', { visibility: null }],
])('does not describe a repository from a record with %s', (_, record) => {
  expect(observed(record)).toEqual({
    ...project,
    names: [project.name],
    name: undefined,
    unavailable: true,
  })
})

it.each([0, -1, 1.5, '42'])('refuses the repository number %s in a record', (id) => {
  const captures = [observation({ id })]

  expect(cards([{ name: project.name }], { captures })).toEqual([
    { names: [project.name], unavailable: true },
  ])
})

it('describes a repository whose record does not tell the visibility', () => {
  expect(observed({ visibility: undefined }).fullName).toBe('example/project')
})

it.each(['/repos/example/project/extra', '/x/repos/example/project'])(
  'ignores a repository record stored under %s',
  (identity) => {
    const [card] = cards([project], { captures: [observation({}, { identity })] })

    expect(card.unavailable).toBe(true)
  },
)

it('publishes only metadata within its limits', () => {
  const longest = 'x'.repeat(200)
  const topics = [
    longest,
    longest + 'x',
    '',
    ['x'],
    ...Array.from({ length: 120 }, String),
  ]

  const card = observed({ topics, language: 'y'.repeat(201), stargazers_count: 5 })

  expect(card.topics).toEqual([longest, ...topics.slice(4, 103)])
  expect([card.language, card.stars]).toEqual(['y'.repeat(200), 5])
})

it.each([['5'], [1.5], [-1], [null]])('counts no stars from %s', (stars) => {
  const card = observed({ stargazers_count: stars, topics: null, language: 12 })

  expect([card.stars, card.topics, card.language]).toEqual([0, [], null])
})

it('keeps a repository unavailable when it was seen last at that very moment', () => {
  const captures = [observation({})]
  const markedAt = (time: string): unknown => {
    const context = { repositories: { [repositoryHash(project)]: time } }
    return cards([project], { captures, context })[0].unavailable
  }

  expect(markedAt('2026-12-01T12:00:00Z')).toBe(true)
  expect(markedAt('2026-12-01T11:59:59Z')).toBeUndefined()
})

it('identifies a repository without a number by its name in lower case', () => {
  const expected = createHash('sha256').update('repository:example/project')

  expect(repositoryHash({ name: 'Example/Project' })).toBe(expected.digest('hex'))
})

it('uses the latest record, and its content when two have the same time', () => {
  const { store, target } = temporaryStore()
  const captures = ['a', 'b', 'c', 'd', 'e'].map((description) =>
    observation({ description }, { identity: '/repos/example/latest' }),
  )
  const old = observation({ description: 'old' }, { capturedAt: '2026-11-01T00:00:00Z' })
  const events = [action('issue_opened', { number: 1 })]
  const { sources } = store.update({ events, captures: [...captures, old] })
  const last = sources
    .filter((source) => source.record.description !== 'old')
    .sort((a, b) => (a.digest < b.digest ? 1 : -1))[0]

  store.prepare(target)

  const { repositories } = read(target, 'repositories.json') as { repositories: Cards }
  expect(repositories[0].description).toBe(last.record.description)
})

it('joins a name without a number to the only repository that ever had it', () => {
  const repositories = [
    { id: 42, name: 'example/renamed' },
    { id: 42, name: 'example/project' },
    { name: 'Example/Project' },
  ]

  expect(cards(repositories)).toEqual([
    {
      id: 42,
      names: ['Example/Project', 'example/project', 'example/renamed'],
      unavailable: true,
    },
  ])
})

it('lists the forms of a name and the repositories in a stable order', () => {
  const repositories = [
    { id: 61, name: 'example/shared' },
    { id: 60, name: 'example/shared' },
    { name: 'example/solo' },
    { name: 'example/Solo' },
    { name: 'example/Alone' },
  ]
  const captures = [
    observation(publicRepo(9, 'Example/solo'), { identity: '/repos/Example/solo' }),
  ]

  const result = cards(repositories, { captures })

  expect(result.map((card) => [card.id, card.names, card.fullName])).toEqual([
    [undefined, ['example/Alone'], undefined],
    [60, ['example/shared'], undefined],
    [61, ['example/shared'], undefined],
    [undefined, ['example/Solo', 'example/solo'], 'Example/solo'],
  ])
})
