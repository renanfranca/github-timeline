import { expect, it } from 'vitest'

import { repositoryHash } from '../../scripts/timeline/repository-identity'
import { observation, project } from '../fixtures/context-activity'
import { publicRepo } from '../fixtures/context-github-fakes'
import { cards } from '../fixtures/repository-cards'

const known = [
  observation(publicRepo(42, 'example/project')),
  observation(publicRepo(55, 'example/solo'), { identity: '/repos/example/solo' }),
]

it('joins a name without a number to its only numbered repository', () => {
  const repositories = [project, { name: 'example/Project' }]

  expect(cards(repositories, { captures: known })).toMatchObject([
    {
      id: 42,
      names: ['example/Project', 'example/project'],
      fullName: 'example/project',
    },
  ])
})

it('describes a repository known only by name without giving it a number', () => {
  const [numbered, solo] = cards([project, { name: 'example/Solo' }], { captures: known })

  expect(numbered).toMatchObject({ id: 42, names: ['example/project'] })
  expect(solo).toMatchObject({ names: ['example/Solo'], fullName: 'example/solo' })
  expect(solo).not.toHaveProperty('id')
})

it('keeps a name apart when it belonged to two numbered repositories', () => {
  const name = 'example/shared'

  expect(cards([{ id: 60, name }, { id: 61, name }, { name }])).toEqual([
    { names: [name], unavailable: true },
    { id: 60, names: [name], unavailable: true },
    { id: 61, names: [name], unavailable: true },
  ])
})

it('describes a repository again when a valid record is newer than its absence', () => {
  const description = 'd'.repeat(5100)
  const seen = (capturedAt: string, record: Record<string, unknown>) =>
    observation(record, { capturedAt })
  const captures = [
    seen('2026-11-30T09:00:00Z', { description: 'Too old' }),
    seen('2026-12-01T12:00:00Z', {
      description,
      language: '   ',
      topics: ['valid', '', 'x'.repeat(201), 123],
      stargazers_count: -5,
    }),
    seen('2026-12-02T00:00:00Z', { visibility: 'internal' }),
    seen('2026-12-02T01:00:00Z', { html_url: 'https://evil.example/project' }),
  ]
  const repositories = { [repositoryHash(project)]: '2026-11-30T10:00:00Z' }

  expect(cards([project], { captures, context: { repositories } })).toEqual([
    {
      id: 42,
      names: ['example/project'],
      fullName: 'example/project',
      description: description.slice(0, 5000),
      language: null,
      topics: ['valid'],
      stars: 0,
      collectedAt: '2026-12-01T12:00:00Z',
      url: 'https://github.com/example/project',
    },
  ])
})
