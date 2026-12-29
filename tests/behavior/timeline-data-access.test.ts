import { expect, it } from 'vitest'

import {
  getDetails,
  getManifest,
  getMonth,
  getRepositories,
} from '../../docs/components/timeline/data-access'
import { UnsupportedVersionError, type MonthEntry } from '../../src/timeline/dataset'
import { dataServers, sha256 } from '../fakes/data-server'
import { opening } from '../fixtures/activity'
import {
  describedRepository,
  detailFile,
  manifestWith,
  monthEntry,
} from '../fixtures/public-files'

const dataServer = dataServers()
const { signal } = new AbortController()

it('fetches a valid manifest with no-cache and the signal that may abort it', async () => {
  const manifest = manifestWith({ gaps: ['events-failed'] })
  const { requests } = dataServer({ 'manifest.json': manifest })

  expect(await getManifest(signal)).toEqual(manifest)
  expect(requests).toEqual([{ url: '/data/manifest.json', cache: 'no-cache', signal }])
})

it.each([[null], ['"ok"'], [{}], [{ version: 1 }]])(
  'reports the manifest %j as an unsupported version',
  async (manifest) => {
    dataServer({ 'manifest.json': manifest })

    await expect(getManifest(signal)).rejects.toBeInstanceOf(UnsupportedVersionError)
  },
)

it('rejects a failed request and a malformed manifest', async () => {
  const server = dataServer({ 'manifest.json': { version: 2, months: 'bad' } })
  server.failNext()

  await expect(getManifest(signal)).rejects.toThrow('Data request failed')
  await expect(getManifest(signal)).rejects.toThrow()
})

// The digest of this month has a byte below 16, whose first zero must not be lost.
const event = opening({
  id: 'evt-pad-0',
  localDate: '2026-12-15',
  timestamp: '2026-12-15T12:00:00Z',
})
const month = JSON.stringify({ version: 2, month: '2026-12', events: [event] })
const digest = sha256(month)

it('fetches a month whose content matches its digest', async () => {
  const { requests } = dataServer({ '2026/2026-12.json': month })

  expect(digest).toMatch(/^(..)*0/)
  expect(await getMonth(monthEntry({ digest }), signal)).toEqual([event])
  expect(requests).toEqual([
    { url: '/data/2026/2026-12.json', cache: 'no-cache', signal },
  ])
})

it('rejects a month whose request failed', async () => {
  dataServer({ '2026/2026-12.json': month }).failNext(503)

  await expect(getMonth(monthEntry({ digest }), signal)).rejects.toThrow(
    'Data request failed',
  )
})

it.each<[string, Partial<MonthEntry>, string]>([
  ['another digest', { digest: 'f'.repeat(64) }, 'Public data digest mismatch'],
  ['another month', { digest, month: '2026-11' }, 'Monthly data mismatch'],
  ['another count', { digest, count: 2 }, 'Monthly data mismatch'],
])('rejects a month announced with %s', async (_, announced, message) => {
  dataServer({ '2026/2026-12.json': month })

  await expect(getMonth(monthEntry(announced), signal)).rejects.toThrow(message)
})

const texts = detailFile('2026-12', 'evt-1', 'Body')

function serverWithDetails() {
  const reference = dataServer().publish('details/2026/2026-12.json', texts)
  return { ...reference, count: 1 }
}

it('gives each text by the identity of its action', async () => {
  const details = serverWithDetails()

  expect((await getDetails(monthEntry({ details }))).get('evt-1')).toEqual(
    texts.details[0],
  )
})

it('rejects the texts of a month that announces none', async () => {
  await expect(getDetails(monthEntry())).rejects.toThrow(
    'No published details for this month',
  )
})

it.each([
  ['another digest', {}, { digest: 'a'.repeat(64) }, 'Public data digest mismatch'],
  ['another month', { month: '2026-11' }, {}, 'Detail data mismatch'],
  ['another count', {}, { count: 2 }, 'Detail data mismatch'],
])('rejects texts announced with %s', async (_, entry, announced, message) => {
  const details = { ...serverWithDetails(), ...announced }

  await expect(getDetails(monthEntry({ ...entry, details }))).rejects.toThrow(message)
})

it('asks for no repository file when none is published', async () => {
  const { requests } = dataServer()

  expect(await getRepositories(manifestWith())).toEqual([])
  expect(requests).toEqual([])
})

it('accepts only the announced repository file', async () => {
  const repositories = [describedRepository]
  const file = { version: 2, repositories }
  const reference = dataServer().publish('repositories.json', file)
  const altered = { ...reference, digest: 'b'.repeat(64) }

  expect(await getRepositories(manifestWith({ repositories: reference }))).toEqual(
    repositories,
  )
  await expect(getRepositories(manifestWith({ repositories: altered }))).rejects.toThrow(
    'Public data digest mismatch',
  )
})
