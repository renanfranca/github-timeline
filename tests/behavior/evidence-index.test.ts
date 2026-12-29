import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { SourceStore } from '../../scripts/timeline/adapters/source-store'
import { evidence, initializedStore, rewriteIndex } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-stored-evidence-')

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
