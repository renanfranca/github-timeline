// @vitest-environment jsdom
import { expect, it } from 'vitest'

import type { RepositoryEntry } from '../../src/timeline/dataset'
import { dataServers } from '../fakes/data-server'
import { mountInlineContext } from '../fakes/inline-context'
import { opening } from '../fixtures/activity'
import {
  describedRepository,
  detailFile,
  manifestWith,
  monthEntry,
} from '../fixtures/public-files'

const dataServer = dataServers()
const decemberFile = 'details/2026/2026-12.json'
const decemberUrl = '/data/' + decemberFile
const event = opening({ id: 'dec-1', localDate: '2026-12-15' })
const first = detailFile('2026-12', 'dec-1', 'First text')
const changed = detailFile('2026-12', 'dec-1', 'Changed text')

function pageWithDetails() {
  const server = dataServer()
  const november = server.publish(
    'details/2026/2026-11.json',
    detailFile('2026-11', 'nov-1', 'November text'),
  )
  const december = server.publish(decemberFile, first)
  const months = [
    monthEntry({
      month: '2026-11',
      filename: '2026/2026-11.json',
      details: { ...november, count: 1 },
    }),
    monthEntry({ details: { ...december, count: 1 } }),
  ]
  return { server, ...mountInlineContext(manifestWith({ months })) }
}

it('loads the texts of the month of an action once', async () => {
  const { server, context, unmount } = pageWithDetails()

  expect(await context.details(event)).toEqual(first.details[0])
  expect(await context.details(event)).toEqual(first.details[0])
  const missing = opening({ id: 'missing', localDate: '2026-12-15' })
  expect(await context.details(missing)).toBeUndefined()
  expect(server.urls()).toEqual([decemberUrl])
  unmount()
})

it('loads the texts again after a new publication, and after a failure', async () => {
  const { server, context, manifest, unmount } = pageWithDetails()
  await context.details(event)
  const details = { ...server.publish(decemberFile, changed), count: 1 }
  manifest.value = manifestWith({ months: [monthEntry({ details })] })
  server.failNext()

  await expect(context.details(event)).rejects.toThrow('Data request failed')
  expect(await context.details(event)).toEqual(changed.details[0])
  unmount()
})

it('refuses the texts of a month that publishes none', async () => {
  const { context, manifest, unmount } = pageWithDetails()
  const october = opening({ id: 'oct', localDate: '2026-10-01' })

  await expect(context.details(october)).rejects.toThrow('No published details')
  manifest.value = manifestWith({ months: [monthEntry()] })
  await expect(context.details(event)).rejects.toThrow('No published details')
  manifest.value = undefined
  await expect(context.details(event)).rejects.toThrow('No published details')
  unmount()
})

const unnumbered: RepositoryEntry = {
  names: ['old/mixed', 'Mixed/Repo'],
  unavailable: true,
}
const ofRepository = (repository: { id?: number; name: string }) =>
  opening({ repository })

function pageWithRepositories() {
  const server = dataServer()
  const repositories = server.publish('repositories.json', {
    version: 2,
    repositories: [unnumbered, describedRepository],
  })
  return { server, ...mountInlineContext(manifestWith({ repositories })) }
}

it('describes no repository before the manifest, or when none is published', async () => {
  const server = dataServer()
  const { context, manifest, unmount } = mountInlineContext()
  const known = ofRepository({ id: 42, name: 'example/project' })

  await expect(context.repository(known)).rejects.toThrow('No manifest')
  manifest.value = manifestWith()
  expect(await context.repository(known)).toBeUndefined()
  expect(server.urls()).toEqual([])
  unmount()
})

it.each([
  ['its number', { id: 42, name: 'totally-different/name' }, describedRepository],
  ['its name in any letter case', { name: 'mixed/repo' }, unnumbered],
  ['nothing', { name: 'unknown/repo' }, undefined],
])('finds a repository by %s', async (_, repository, expected) => {
  const { context, unmount } = pageWithRepositories()

  expect(await context.repository(ofRepository(repository))).toEqual(expected)
  unmount()
})

it('asks for the repositories again only after a failure', async () => {
  const { server, context, unmount } = pageWithRepositories()
  const known = ofRepository({ id: 42, name: 'example/project' })
  server.failNext()

  await expect(context.repository(known)).rejects.toThrow('Data request failed')
  expect(await context.repository(known)).toEqual(describedRepository)
  await context.repository(ofRepository({ name: 'mixed/repo' }))

  expect(server.urls()).toEqual(['/data/repositories.json', '/data/repositories.json'])
  unmount()
})
