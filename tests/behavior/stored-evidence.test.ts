import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import {
  parseSourceJson,
  SourceStore,
} from '../../scripts/timeline/adapters/source-store'
import { opening } from '../fixtures/activity'
import { evidence, initializedStore, rewriteIndex } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-stored-evidence-')
const megabyte = 1024 * 1024

it.each([
  ['42', 42],
  ['-2.50', -2.5],
  ['0.0', 0],
  ['0e5', 0],
  ['-0.0', -0],
  ['1200', 1200],
  ['12.00', 12],
  ['10.10', 10.1],
  ['1.2E+3', 1200],
  ['12e-1', 1.2],
  ['0.00120', 0.0012],
  ['1e-7', 1e-7],
  ['9007199254740991', 9007199254740991],
])('reads the exact number %s as a number', (token, value) => {
  expect(parseSourceJson(token)).toBe(value)
})

it.each([
  ['1e400'],
  ['-1e400'],
  ['9007199254740992'],
  ['9007199254740993'],
  ['0.10000000000000000001'],
  ['-0.10000000000000000001'],
  ['1e-400'],
  ['100000000000000000000.5'],
])('keeps every digit of %s, which a number cannot hold', (token) => {
  expect(JSON.stringify(parseSourceJson(`{"value":${token}}`))).toBe(`{"value":${token}}`)
})

it('stores a record with ordered keys and exact numbers', () => {
  const root = temporaryRoot()
  const record = parseSourceJson(
    '{"b":[{"z":1,"y":null}],"C":true,"a":9007199254740993,"id":"900"}',
  ) as Record<string, unknown>

  const { sources } = initializedStore(root).update({ captures: [evidence({ record })] })

  const file = join(root, 'source-objects', sources[0].digest + '.json')
  expect(readFileSync(file, 'utf8')).toBe(
    '{"C":true,"a":9007199254740993,"b":[{"y":null,"z":1}],"id":"900"}\n',
  )
})

it.each([[Infinity], [2 ** 60]])('refuses the inexact number %s', (value) => {
  const store = initializedStore(temporaryRoot())

  expect(() => store.update({ captures: [evidence({ record: { value } })] })).toThrow(
    'Invalid source JSON number',
  )
})

it('leaves the diffs of the changed files out of the stored record', () => {
  const files = [{ patch: '@@', filename: 'a.ts' }, { filename: 'b.ts' }, null, 'c.ts']

  const { sources } = initializedStore(temporaryRoot()).update({
    captures: [evidence({ record: { files } })],
  })

  expect(sources[0].record).toEqual({
    files: [{ filename: 'a.ts' }, { filename: 'b.ts' }, null, 'c.ts'],
  })
})

it('accepts a record of 64 MiB and refuses a larger one', () => {
  const written: number[] = []
  const store = new SourceStore(temporaryRoot(), (_, bytes) => written.push(bytes.length))
  const overhead = '{"text":""}\n'.length
  const ofSize = (size: number): Parameters<SourceStore['stage']>[1] => [
    evidence({ record: { text: 'x'.repeat(size - overhead) } }),
  ]

  store.stage([], ofSize(64 * megabyte))

  expect(written[0]).toBe(64 * megabyte)
  expect(() => store.stage([], ofSize(64 * megabyte + 1))).toThrow(
    'Source record exceeds bounded size',
  )
})

it('joins what two captures of the same record explained', () => {
  const store = initializedStore(temporaryRoot())
  const first = opening()
  const second = opening({
    id: 'repo:42:pr_opened:8',
    resource: { number: 8 },
    url: 'https://github.com/example/project/pull/8',
    sourceRefs: [{ source: 'rest-search', id: 'pr:8:opened' }],
  })
  const captures = [
    evidence({ events: [first] }),
    evidence({ events: [first, second], capturedAt: '2026-12-20T12:30:00Z' }),
  ]

  const { sources } = store.update({ events: [first, second], captures })

  expect(sources).toHaveLength(1)
  expect(sources[0].capturedAt).toBe('2026-12-20T12:00:00Z')
  expect(sources[0].events.map((event) => event.id)).toEqual([first.id, second.id])
})

it.each([
  [true, true, true],
  [true, undefined, undefined],
  [undefined, true, undefined],
])(
  'keeps a record to retry (%s, then %s) only while no capture resolved it',
  (before, after, retryable) => {
    const store = initializedStore(temporaryRoot())
    store.update({ captures: [evidence({ retryable: before })] })

    const { sources } = store.update({ captures: [evidence({ retryable: after })] })

    expect(sources.map((source) => source.retryable)).toEqual([retryable])
  },
)

it.each([
  [true, undefined, true],
  [undefined, true, true],
  [undefined, undefined, undefined],
])(
  'remembers that a removed action was in a record (%s, then %s)',
  (before, after, suppressed) => {
    const store = initializedStore(temporaryRoot())
    store.update({ captures: [evidence({ suppressed: before })] })

    const { sources } = store.update({ captures: [evidence({ suppressed: after })] })

    expect(sources.map((source) => source.suppressed)).toEqual([suppressed])
  },
)

it('writes each record and index once', () => {
  const store = initializedStore(temporaryRoot())
  const { sources } = store.update({ captures: [evidence()] })
  const written: string[] = []
  const reader = new SourceStore(store.root, (path) => written.push(path))

  reader.stage(sources, [evidence({ identity: '901' }), evidence({ identity: '900' })])
  reader.stage([], [evidence()])

  expect(written.map((path) => path.includes('source-objects'))).toEqual([false])
})

it('orders the evidence by month and by identity', () => {
  const root = temporaryRoot()
  const captures = [
    evidence({ identity: 'b', day: '2026-12-01' }),
    evidence({ identity: 'c' }),
    evidence({ identity: 'B' }),
    evidence({ identity: 'a' }),
  ]

  const { manifest, sources } = initializedStore(root).update({ captures })

  expect(Object.keys(manifest.sourceIndexes)).toEqual(['2026-11', '2026-12'])
  expect(sources.map((source) => source.identity)).toEqual(['a', 'B', 'c', 'b'])
})

it('refuses evidence whose consulted period is reversed', () => {
  const store = initializedStore(temporaryRoot())
  const actionRange = { from: '2026-11-30', to: '2026-11-29' }

  expect(() => store.update({ captures: [evidence({ actionRange })] })).toThrow()
  expect(store.recover().sources).toEqual([])
})

it.each([
  [
    'an entry of another month',
    'Invalid source month',
    (entries: Record<string, unknown>[]) => [
      ...entries,
      { ...entries[0], day: '2026-12-01' },
    ],
  ],
  [
    'a repeated entry',
    'Duplicate source capture',
    (entries: Record<string, unknown>[]) => [...entries, ...entries],
  ],
])('refuses an index with %s', (_, reason, change) => {
  const root = temporaryRoot()
  const store = initializedStore(root)
  rewriteIndex(root, store.update({ captures: [evidence()] }), change)

  expect(() => store.read()).toThrow(reason)
})

it.each([['source-indexes'], ['source-objects']])(
  'refuses an unreferenced file in %s until the store is recovered',
  (directory) => {
    const root = temporaryRoot()
    const store = initializedStore(root)
    store.update({ captures: [evidence()] })
    const kept = readdirSync(join(root, directory))
    writeFileSync(join(root, directory, 'orphan.json'), '{}')

    expect(() => store.validate()).toThrow('Unreferenced source object: orphan.json')
    store.recover()

    expect(readdirSync(join(root, directory))).toEqual(kept)
    expect(store.validate().sources).toHaveLength(1)
  },
)
