import {
  fstatSync,
  fsyncSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { atomicWrite } from '../../scripts/timeline/adapters/snapshot-storage'
import { digest } from '../../scripts/timeline/adapters/snapshot-store'
import { opening } from '../fixtures/activity'
import { initializedStore, patchManifest } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-manifest-safety-')
const hash = 'a'.repeat(64)

it.each([[null], [{}], [[]], ['text']])(
  'refuses the manifest %o, which names no storage version',
  (manifest) => {
    const root = temporaryRoot()
    const store = initializedStore(root)
    patchManifest(root, () => manifest)

    expect(() => store.read()).toThrow('Unsupported storage version: undefined')
  },
)

it.each([
  ['collector', { recentFrom: null, settled: {}, exclusions: [hash, hash] }],
  ['context', { pending: [hash, hash], unavailable: {}, repositories: {} }],
  [
    'context',
    { pending: [], unavailable: {}, repositories: {}, pendingRepositories: [hash, hash] },
  ],
])('refuses a manifest whose %s repeats a hash', (field, value) => {
  const root = temporaryRoot()
  const store = initializedStore(root)
  patchManifest(root, (manifest) => ({ ...manifest, [field]: value }))

  expect(() => store.read()).toThrow()
})

it('refuses the actions of one month stored as another month', () => {
  const root = temporaryRoot()
  const store = initializedStore(root)
  const [entry] = store.update({ events: [opening()] }).manifest.months
  const file = join(root, 'objects', entry.digest + '.json')
  const { events } = JSON.parse(readFileSync(file, 'utf8')) as { events: object[] }
  const moved = events.map((event) => ({
    ...event,
    timestamp: '2026-12-01T12:00:00Z',
    localDate: '2026-12-01',
  }))
  const bytes = JSON.stringify({ version: 1, month: '2026-12', events: moved })
  writeFileSync(join(root, 'objects', digest(bytes) + '.json'), bytes)
  patchManifest(root, (manifest) => ({
    ...manifest,
    months: [{ ...entry, digest: digest(bytes) }],
  }))

  expect(() => store.read()).toThrow('Monthly manifest mismatch: 2026-11')
})

it('accepts an empty store without the folders that Git does not keep', () => {
  const root = temporaryRoot()
  const store = initializedStore(root)
  rmdirSync(join(root, 'objects'))

  expect(store.validate().events).toEqual([])
})

it('leaves no temporary file when a write cannot replace its target', () => {
  const root = temporaryRoot()
  const target = join(root, 'data', 'manifest.json')
  mkdirSync(join(target, 'occupied'), { recursive: true })

  expect(() => atomicWrite(target, 'new')).toThrow()

  expect(readdirSync(join(root, 'data'))).toEqual(['manifest.json'])
})

it('saves the contents before giving them their name, and then saves the name', () => {
  const root = temporaryRoot()
  const target = join(root, 'manifest.json')
  writeFileSync(target, 'old')
  const descriptors: number[] = []
  const moments: { names: string[]; contents: string }[] = []

  atomicWrite(target, 'new', (descriptor) => {
    fsyncSync(descriptor)
    descriptors.push(descriptor)
    const names = readdirSync(root).filter((name) => name !== 'manifest.json')
    moments.push({ names, contents: readFileSync(target, 'utf8') })
  })

  expect(moments).toEqual([
    {
      names: [expect.stringMatching(/^manifest\.json\.[a-f0-9-]{36}\.tmp$/)],
      contents: 'old',
    },
    { names: [], contents: 'new' },
  ])
  const [released] = descriptors
  expect(() => fstatSync(released)).toThrow('EBADF')
})
