import { createHash } from 'node:crypto'

import { afterEach, beforeEach, expect, it } from 'vitest'

import {
  getDetails,
  getManifest,
  getMonth,
  getRepositories,
} from '../../docs/components/timeline/data-access'
import {
  UnsupportedVersionError,
  type DetailFile,
  type Manifest,
  type MonthEntry,
  type RepositoryEntry,
} from '../../src/timeline/dataset'
import { opening } from '../fixtures/activity'

type Recorded = {
  url: string
  cache: RequestCache | undefined
  signal: AbortSignal | null | undefined
}

const originalFetch = globalThis.fetch
let requests: Recorded[] = []
let responder: (url: string) => Response = () => new Response('Missing', { status: 404 })
const sha256 = (content: string): string =>
  createHash('sha256').update(content).digest('hex')
const json = (body: unknown): Response =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
const manifest = (overrides: Partial<Manifest> = {}): Manifest => ({
  version: 2,
  lastUpdated: null,
  months: [],
  gaps: [],
  repositories: null,
  ...overrides,
})
const monthEntry = (overrides: Partial<MonthEntry> = {}): MonthEntry => ({
  month: '2026-12',
  filename: '2026/2026-12.json',
  digest: '0'.repeat(64),
  count: 1,
  coverage: [],
  ...overrides,
})

beforeEach(() => {
  requests = []
  responder = () => new Response('Missing', { status: 404 })
  globalThis.fetch = async (input, init) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    requests.push({ url, cache: init?.cache, signal: init?.signal })
    return responder(url)
  }
})
afterEach(() => {
  globalThis.fetch = originalFetch
})

it('fetches a valid v2 manifest with no-cache and abort signal', async () => {
  const expected = manifest({ gaps: ['events-failed'] })
  const controller = new AbortController()
  responder = () => json(expected)

  expect(await getManifest(controller.signal)).toEqual(expected)
  expect(requests).toEqual([
    { url: '/data/manifest.json', cache: 'no-cache', signal: controller.signal },
  ])
})

it('rejects unsupported, non-object, HTTP-failed and malformed manifests', async () => {
  const { signal } = new AbortController()
  for (const payload of [null, '"ok"', {}, { version: 1 }]) {
    responder = () => json(payload)
    await expect(getManifest(signal)).rejects.toBeInstanceOf(UnsupportedVersionError)
  }
  responder = () => new Response('Unavailable', { status: 500 })
  await expect(getManifest(signal)).rejects.toThrow('Data request failed')
  responder = () => json({ version: 2, months: 'bad' })
  await expect(getManifest(signal)).rejects.toThrow()
})

it('verifies digest byte padding, month and count for monthly data', async () => {
  const event = opening({
    id: 'evt-pad-0',
    localDate: '2026-12-15',
    timestamp: '2026-12-15T12:00:00Z',
  })
  const body = JSON.stringify({ version: 2, month: '2026-12', events: [event] })
  const digest = sha256(body)
  expect(digest.match(/(?:^|(?<=^(?:..)+))0/)).not.toBeNull()
  const controller = new AbortController()
  responder = () => json(body)

  expect(await getMonth(monthEntry({ digest }), controller.signal)).toEqual([event])
  expect(requests).toEqual([
    { url: '/data/2026/2026-12.json', cache: 'no-cache', signal: controller.signal },
  ])
  responder = () => new Response('Unavailable', { status: 503 })
  await expect(getMonth(monthEntry({ digest }), controller.signal)).rejects.toThrow(
    'Data request failed',
  )
  responder = () => json(body)
  await expect(
    getMonth(monthEntry({ digest: 'f'.repeat(64) }), controller.signal),
  ).rejects.toThrow('Public data digest mismatch')
  await expect(
    getMonth(monthEntry({ month: '2026-11', digest }), controller.signal),
  ).rejects.toThrow('Monthly data mismatch')
  await expect(
    getMonth(monthEntry({ digest, count: 2 }), controller.signal),
  ).rejects.toThrow('Monthly data mismatch')
})

it('loads verified details keyed by event id and rejects invalid detail references', async () => {
  await expect(getDetails(monthEntry())).rejects.toThrow(
    'No published details for this month',
  )
  const file: DetailFile = {
    version: 2,
    month: '2026-12',
    details: [
      { id: 'evt-1', kind: 'pr', text: 'Body', capturedAt: '2026-12-15T12:00:00Z' },
    ],
  }
  const body = JSON.stringify(file)
  const digest = sha256(body)
  const details = { filename: 'details/2026/2026-12.json', digest, count: 1 }
  responder = () => json(body)

  expect((await getDetails(monthEntry({ details }))).get('evt-1')).toEqual(
    file.details[0],
  )
  await expect(
    getDetails(monthEntry({ details: { ...details, digest: 'a'.repeat(64) } })),
  ).rejects.toThrow('Public data digest mismatch')
  await expect(getDetails(monthEntry({ month: '2026-11', details }))).rejects.toThrow(
    'Detail data mismatch',
  )
  await expect(
    getDetails(monthEntry({ details: { ...details, count: 2 } })),
  ).rejects.toThrow('Detail data mismatch')
})

it('returns empty repositories without fetching and verifies published repository files', async () => {
  expect(await getRepositories(manifest())).toEqual([])
  expect(requests).toEqual([])
  const repositories: RepositoryEntry[] = [
    {
      id: 42,
      names: ['example/project'],
      fullName: 'example/project',
      description: 'Test',
      language: 'TypeScript',
      topics: ['timeline'],
      stars: 7,
      collectedAt: '2026-12-15T12:00:00Z',
      url: 'https://github.com/example/project',
    },
  ]
  const body = JSON.stringify({ version: 2, repositories })
  const digest = sha256(body)
  responder = () => json(body)

  expect(
    await getRepositories(
      manifest({ repositories: { filename: 'repositories.json', digest } }),
    ),
  ).toEqual(repositories)
  await expect(
    getRepositories(
      manifest({
        repositories: { filename: 'repositories.json', digest: 'b'.repeat(64) },
      }),
    ),
  ).rejects.toThrow('Public data digest mismatch')
})
