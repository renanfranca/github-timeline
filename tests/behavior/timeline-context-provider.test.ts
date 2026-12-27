// @vitest-environment jsdom
import { createHash } from 'node:crypto'

import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { defineComponent, h, inject, ref } from 'vue'

import { provideInlineContext } from '../../docs/components/timeline/context-provider'
import {
  inlineContextKey,
  type InlineContext,
} from '../../docs/components/timeline/inline-context'
import type { DetailFile, Manifest, RepositoryEntry } from '../../src/timeline/dataset'
import { opening } from '../fixtures/activity'

const originalFetch = globalThis.fetch
let fetchCalls: string[] = []
let files = new Map<string, string>()
let nextFailure: string | undefined

function registerFile(
  filename: string,
  data: unknown,
): { filename: string; digest: string } {
  const body = JSON.stringify(data)
  files.set('/data/' + filename, body)
  return { filename, digest: createHash('sha256').update(body).digest('hex') }
}

function mountProvider(initial: Manifest | undefined): {
  context: InlineContext
  manifest: ReturnType<typeof ref<Manifest | undefined>>
  unmount: () => void
} {
  const manifest = ref<Manifest | undefined>(initial)
  const selection = ref(undefined)
  let captured: InlineContext | undefined
  const Child = defineComponent({
    setup() {
      captured = inject(inlineContextKey)
      return () => null
    },
  })
  const Parent = defineComponent({
    setup() {
      provideInlineContext(manifest, selection, () => {})
      return () => h(Child)
    },
  })
  const wrapper = mount(Parent)
  expect(captured).toBeDefined()
  return { context: captured!, manifest, unmount: () => wrapper.unmount() }
}

beforeEach(() => {
  fetchCalls = []
  files = new Map()
  nextFailure = undefined
  globalThis.fetch = async (input) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    fetchCalls.push(url)
    if (nextFailure === url) {
      nextFailure = undefined
      return new Response('Unavailable', { status: 500 })
    }
    const body = files.get(url)
    return body
      ? new Response(body, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      : new Response('Not found', { status: 404 })
  }
})
afterEach(() => {
  globalThis.fetch = originalFetch
})

it('loads details for the event month, caches by digest, refreshes on change and retries on error', async () => {
  const detailOf = (month: string, id: string, text: string): DetailFile => ({
    version: 2,
    month,
    details: [{ id, kind: 'pr', text, capturedAt: `${month}-15T12:00:00Z` }],
  })
  const nov = registerFile(
    'details/2026/2026-11.json',
    detailOf('2026-11', 'nov-1', 'Nov'),
  )
  const decV1 = detailOf('2026-12', 'dec-1', 'Dec v1')
  const decRef = registerFile('details/2026/2026-12.json', decV1)
  const event = opening({ id: 'dec-1', localDate: '2026-12-15' })
  const baseEntry = {
    filename: '2026/2026-12.json',
    digest: '0'.repeat(64),
    count: 1,
    coverage: [],
  }

  const { context, manifest, unmount } = mountProvider({
    version: 2,
    lastUpdated: null,
    gaps: [],
    repositories: null,
    months: [
      {
        ...baseEntry,
        month: '2026-11',
        filename: '2026/2026-11.json',
        details: { ...nov, count: 1 },
      },
      { ...baseEntry, month: '2026-12', details: { ...decRef, count: 1 } },
    ],
  })

  expect(await context.details(event)).toEqual(decV1.details[0])
  expect(await context.details(event)).toEqual(decV1.details[0])
  expect(
    await context.details(opening({ id: 'missing', localDate: '2026-12-15' })),
  ).toBeUndefined()
  expect(fetchCalls).toEqual(['/data/details/2026/2026-12.json'])

  const decV2 = detailOf('2026-12', 'dec-1', 'Dec v2')
  const updatedRef = registerFile('details/2026/2026-12.json', decV2)
  manifest.value = {
    ...manifest.value!,
    months: [{ ...baseEntry, month: '2026-12', details: { ...updatedRef, count: 1 } }],
  }
  nextFailure = '/data/details/2026/2026-12.json'
  await expect(context.details(event)).rejects.toThrow('Data request failed')
  expect(await context.details(event)).toEqual(decV2.details[0])

  await expect(
    context.details(opening({ id: 'oct', localDate: '2026-10-01' })),
  ).rejects.toThrow('No published details')
  manifest.value = { ...manifest.value!, months: [{ ...baseEntry, month: '2026-12' }] }
  await expect(context.details(event)).rejects.toThrow('No published details')
  manifest.value = undefined
  await expect(context.details(event)).rejects.toThrow('No published details')
  unmount()
})

it('resolves repositories by id then case-insensitive name, handles missing manifests and caches by digest', async () => {
  const renamed: RepositoryEntry = {
    id: 10,
    names: ['old/name', 'New/Name'],
    fullName: 'New/Name',
    description: null,
    language: 'TypeScript',
    topics: [],
    stars: 3,
    collectedAt: '2026-12-15T12:00:00Z',
    url: 'https://github.com/New/Name',
  }
  const withoutId: RepositoryEntry = {
    names: ['old/mixed', 'Mixed/Repo'],
    unavailable: true,
  }
  const repoRef = registerFile('repositories.json', {
    version: 2,
    repositories: [withoutId, renamed],
  })
  const { context, manifest, unmount } = mountProvider(undefined)
  const event = opening({ repository: { id: 10, name: 'totally-different/name' } })

  await expect(context.repository(event)).rejects.toThrow('No manifest')
  manifest.value = {
    version: 2,
    lastUpdated: null,
    gaps: [],
    months: [],
    repositories: null,
  }
  expect(await context.repository(event)).toBeUndefined()
  expect(fetchCalls).toEqual([])

  manifest.value = { ...manifest.value, repositories: repoRef }
  nextFailure = '/data/repositories.json'
  await expect(context.repository(event)).rejects.toThrow('Data request failed')
  expect(await context.repository(event)).toEqual(renamed)
  expect(
    await context.repository(opening({ repository: { name: 'mixed/repo' } })),
  ).toEqual(withoutId)
  expect(
    await context.repository(opening({ repository: { name: 'unknown/repo' } })),
  ).toBeUndefined()
  expect(fetchCalls).toEqual(['/data/repositories.json', '/data/repositories.json'])
  unmount()
})
