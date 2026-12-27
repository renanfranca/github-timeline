import { expect, it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { digest, SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { logicalHash, removalHashes } from '../../scripts/timeline/known-events'
import { opening } from '../fixtures/activity'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-store-integrity-')

function newStore() {
  const root = temporaryRoot()
  const store = new SnapshotStore(root)
  store.initialize()
  return { root, store }
}

function writeManifest(root: string, patch: (manifest: Record<string, unknown>) => Record<string, unknown>) {
  const path = join(root, 'manifest.json')
  const current = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
  writeFileSync(path, JSON.stringify(patch(current)))
}

it('keeps provisional exclusions unresolved and flags identity conflict when two numeric repos match', () => {
  const { root, store } = newStore()
  const provisional = opening({ id: 'repo:example/project:pr_opened:7', repository: { name: 'example/project' } })
  store.update({ events: [provisional] })
  store.remove(provisional.id)
  const beforeExclusions = store.validate().manifest.collector.exclusions

  const firstNumeric = opening({
    id: 'repo:42:pr_opened:7',
    repository: { id: 42, name: 'example/project' },
    sourceRefs: [{ source: 'gharchive', id: '101' }],
  })
  const secondNumeric = opening({
    id: 'repo:43:pr_opened:7',
    repository: { id: 43, name: 'example/project' },
    sourceRefs: [{ source: 'gharchive', id: '102' }],
  })
  const result = store.update({
    events: [firstNumeric, secondNumeric],
    coverage: [{ source: 'gharchive', from: '2026-11-01', to: '2026-11-30', status: 'consulted', reasons: [] }],
    settled: { gharchive: [{ from: '2026-11-01', to: '2026-11-30' }] },
  })

  expect(result.conflicts).toContain('Ambiguous excluded repository identity')
  expect(result.events).toEqual([])
  expect(result.manifest.collector.exclusions).toEqual(beforeExclusions)
  expect(result.manifest.collector.settled.gharchive).toBeUndefined()
  expect(result.manifest.gaps).toContain('Unresolved event identity conflict')
  expect(result.manifest.months[0].coverage).toContainEqual({
    source: 'gharchive',
    from: '2026-11-01',
    to: '2026-11-30',
    status: 'partial',
    reasons: ['identity-conflict'],
  })

  const target = join(root, 'public')
  store.prepare(target)
  const publicManifest = JSON.parse(readFileSync(join(target, 'manifest.json'), 'utf8'))
  expect(publicManifest.gaps).toContain('Unresolved event identity conflict')
})

it('migrates pending and unavailable context keys when provisional events gain numeric repository IDs', () => {
  const { store } = newStore()
  const pendingEv = opening({ id: 'repo:example/project:pr_opened:7', repository: { name: 'example/project' }, resource: { number: 7 } })
  const unavailableEv = opening({
    id: 'repo:example/project:pr_opened:8',
    repository: { name: 'example/project' },
    resource: { number: 8 },
    url: 'https://github.com/example/project/pull/8',
    sourceRefs: [{ source: 'rest-search', id: 'pr:8:opened' }],
  })
  store.update({ events: [pendingEv, unavailableEv] })
  store.update({
    context: {
      pending: [logicalHash(pendingEv.id)],
      unavailable: { [logicalHash(unavailableEv.id)]: '2026-12-20T12:00:00Z' },
    },
  })

  const promotedPending = opening({ id: 'repo:42:pr_opened:7', repository: { id: 42, name: 'example/project' }, resource: { number: 7 }, sourceRefs: [{ source: 'rest-events', id: '901' }] })
  const promotedUnavailable = opening({
    id: 'repo:42:pr_opened:8',
    repository: { id: 42, name: 'example/project' },
    resource: { number: 8 },
    url: 'https://github.com/example/project/pull/8',
    sourceRefs: [{ source: 'rest-events', id: '902' }],
  })
  const after = store.update({ events: [promotedPending, promotedUnavailable] })

  expect(after.events.map(event => event.id).sort()).toEqual(['repo:42:pr_opened:7', 'repo:42:pr_opened:8'])
  expect(after.manifest.context?.pending).toEqual([logicalHash('repo:42:pr_opened:7')])
  expect(after.manifest.context?.unavailable).toEqual({ [logicalHash('repo:42:pr_opened:8')]: '2026-12-20T12:00:00Z' })
})

it('preserves prior rest-events coverage across missed windows, coalesces adjacent consulted ranges, and deduplicates archive diagnostics', () => {
  const { store } = newStore()
  store.update({
    coverage: [
      { source: 'rest-events', from: '2026-11-10', to: '2026-11-20', status: 'partial', reasons: ['events-failed'] },
      { source: 'rest-search', from: '2026-11-01', to: '2026-11-30', status: 'partial', reasons: ['search-failed'] },
    ],
  })

  const missed = store.update({
    coverage: [{ source: 'rest-events', from: '2026-11-01', to: '2026-11-30', status: 'partial', reasons: ['events-missed-window', 'events-retention-limit'] }],
  })
  expect(missed.manifest.months[0].coverage.filter(record => record.source === 'rest-events')).toEqual([
    { source: 'rest-events', from: '2026-11-01', to: '2026-11-09', status: 'partial', reasons: ['events-missed-window', 'events-retention-limit'] },
    { source: 'rest-events', from: '2026-11-10', to: '2026-11-20', status: 'partial', reasons: ['events-failed'] },
    { source: 'rest-events', from: '2026-11-21', to: '2026-11-30', status: 'partial', reasons: ['events-missed-window', 'events-retention-limit'] },
  ])

  store.update({ coverage: [{ source: 'rest-search', from: '2026-11-10', to: '2026-11-15', status: 'consulted', reasons: [] }] })
  const merged = store.update({ coverage: [{ source: 'rest-search', from: '2026-11-16', to: '2026-11-20', status: 'consulted', reasons: [] }] })
  expect(merged.manifest.months[0].coverage.filter(record => record.source === 'rest-search')).toEqual([
    { source: 'rest-search', from: '2026-11-01', to: '2026-11-09', status: 'partial', reasons: ['search-failed'] },
    { source: 'rest-search', from: '2026-11-10', to: '2026-11-20', status: 'consulted', reasons: [] },
    { source: 'rest-search', from: '2026-11-21', to: '2026-11-30', status: 'partial', reasons: ['search-failed'] },
  ])

  const fullArchive = { source: 'gharchive' as const, from: '2026-11-01', to: '2026-11-30', status: 'partial' as const, reasons: ['archive-declared-full', 'unsupported-event'] }
  const diagnostic = { source: 'gharchive' as const, from: '2026-11-05', to: '2026-11-05', status: 'partial' as const, reasons: ['archive-invalid-record'] }
  store.update({ coverage: [fullArchive] })
  store.update({ coverage: [diagnostic] })
  const archive = store.update({ coverage: [diagnostic] })
  expect(archive.manifest.months[0].coverage.filter(record => record.source === 'gharchive')).toEqual([fullArchive, diagnostic])
})

it('rejects corrupt, mismatched, duplicated, excluded, out-of-order, and unreferenced snapshot objects', () => {
  const corrupt = newStore()
  const entry = corrupt.store.update({ events: [opening()] }).manifest.months[0]
  writeFileSync(join(corrupt.root, 'objects', entry.digest + '.json'), '{}')
  expect(() => corrupt.store.read()).toThrow(/Monthly digest mismatch/)

  const mismatch = newStore()
  const mismatchEntry = mismatch.store.update({ events: [opening()] }).manifest.months[0]
  writeManifest(mismatch.root, manifest => ({ ...manifest, months: [{ ...mismatchEntry, count: 2 }] }))
  expect(() => mismatch.store.read()).toThrow(/Monthly manifest mismatch/)

  const duplicate = newStore()
  const nov = opening()
  const dec = opening({ id: 'repo:42:pr_opened:8', resource: { number: 8 }, timestamp: '2026-12-01T12:00:00Z', localDate: '2026-12-01', url: 'https://github.com/example/project/pull/8', sourceRefs: [{ source: 'rest-search', id: 'pr:8:opened' }] })
  const twoMonths = duplicate.store.update({ events: [nov, dec] }).manifest.months
  const dupBytes = JSON.stringify({ version: 1, month: '2026-12', events: [{ ...nov, timestamp: '2026-12-01T12:00:00Z', localDate: '2026-12-01' }] })
  const dupDigest = digest(dupBytes)
  writeFileSync(join(duplicate.root, 'objects', dupDigest + '.json'), dupBytes)
  writeManifest(duplicate.root, manifest => ({
    ...manifest,
    months: [{ ...twoMonths[0], digest: dupDigest, count: 1 }, twoMonths[1]],
  }))
  expect(() => duplicate.store.read()).toThrow(/Duplicate event ID across months/)

  const excluded = newStore()
  const ev = opening()
  excluded.store.update({ events: [ev] })
  writeManifest(excluded.root, manifest => ({
    ...manifest,
    collector: { ...(manifest.collector as object), exclusions: [...removalHashes(ev)].sort() },
  }))
  expect(() => excluded.store.read()).toThrow(/Excluded event present in active snapshot/)

  const unordered = newStore()
  const orderedMonths = unordered.store.update({ events: [nov, dec] }).manifest.months
  writeManifest(unordered.root, manifest => ({ ...manifest, months: [...orderedMonths].reverse() }))
  expect(() => unordered.store.read()).toThrow(/Manifest months out of order/)

  const orphan = newStore()
  orphan.store.update({ events: [opening()] })
  writeFileSync(join(orphan.root, 'objects', 'orphan.json'), '{}')
  expect(() => orphan.store.read()).not.toThrow()
  expect(() => orphan.store.validate()).toThrow(/Unreferenced snapshot objects/)
  orphan.store.recover()
  expect(() => orphan.store.validate()).not.toThrow()
})
