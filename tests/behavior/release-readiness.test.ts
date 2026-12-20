import { expect, it } from 'vitest'
import { emptyManifest } from '../../src/timeline/dataset'
import { validateRelease, type ReleaseEvidence } from '../../scripts/timeline/release'
import { digest } from '../../scripts/timeline/adapters/snapshot-store'
import { archiveQuery } from '../../scripts/timeline/adapters/gharchive'
import { opening } from '../fixtures/activity'

it('blocks initial release when evidence is missing or the archive verification is incomplete', () => {
  const snapshot = { manifest: emptyManifest, events: [] }
  expect(() => validateRelease(snapshot, undefined)).toThrow(/November 2026/)
  expect(() => validateRelease(snapshot, { month: '2026-11', exportComplete: false })).toThrow()
})

it('matches the approved archive and REST sample to actual normalized content, and allows later privacy removals after recorded publication', () => {
  const event = opening({
    sourceRefs: [{ source: 'gharchive', id: '900' }, { source: 'rest-search', id: 'pr:7:opened' }],
  })
  const hash = 'a'.repeat(64)
  const evidence: ReleaseEvidence = {
    version: 1, month: '2026-11', verifiedAt: '2026-12-20T01:00:00Z',
    query: {
      start: '2026-11-01T03:00:00Z', end: '2026-12-01T03:00:00Z',
      tables: ['githubarchive.month.202611', 'githubarchive.day.20261201'],
      schemaVerified: true, estimatedBytes: 100, availableQuotaBytes: 200, maximumBytesBilled: 200,
      queryDigest: digest(archiveQuery('2026-11')), exportDigest: 'b'.repeat(64), completeExport: true,
      recordCount: 1, authorizedBy: 'renanfranca', authorizedAt: '2026-12-20T00:00:00Z',
    },
    archive: { normalizedEvents: 1, excludedRecords: 0, disagreements: ['sample reconciled'] },
    rest: { reconciledAt: '2026-12-20T01:00:00Z', overlapCount: 1 },
    samples: [{ eventId: event.id, archiveId: '900', type: 'pr_opened', timestamp: event.timestamp, url: event.url, comparison: 'matched public resource' }],
    realPr: { status: 'withheld', reason: 'Public endpoint confirmed unavailable during this controlled test', checkedAt: '2026-12-20T01:00:00Z', visibility: 'inaccessible' },
    privacy: { reviewedAt: '2026-12-20T01:00:00Z', reviewedBy: 'renanfranca', confirmedPublic: true, removedResources: 0 },
    approval: { by: 'renanfranca', at: '2026-12-20T02:00:00Z', manifestDigest: 'c'.repeat(64), novemberDigest: hash },
  }
  const snapshot = { events: [event], manifest: {
    ...emptyManifest, months: [{ month: '2026-11', filename: '2026/2026-11.json', count: 1, digest: hash,
      coverage: [
        { source: 'gharchive' as const, from: '2026-11-01', to: '2026-11-30', status: 'consulted' as const, reasons: ['archive-declared-full'] },
        { source: 'rest-search' as const, from: '2026-11-01', to: '2026-11-30', status: 'consulted' as const, reasons: [] },
      ] }],
  } }
  expect(() => validateRelease(snapshot, { ...evidence, approval: { ...evidence.approval, novemberDigest: 'd'.repeat(64) } })).toThrow()
  expect(() => validateRelease(snapshot, evidence)).not.toThrow()
  expect(() => validateRelease({ manifest: emptyManifest, events: [] }, evidence)).toThrow()
  expect(() => validateRelease({ manifest: emptyManifest, events: [] }, {
    ...evidence, publication: { runId: 71, commit: 'a'.repeat(40), at: '2026-12-20T03:00:00Z', url: 'https://renanfranca.github.io/github-timeline/' },
  })).not.toThrow()
})
