import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { coverageForMonth, digestSchema, serialize, type Manifest } from '../../src/timeline/dataset'
import { eventTypeSchema, timestampSchema } from '../../src/timeline/events'
import { archiveQuery } from './adapters/gharchive'
import { digest, SnapshotStore, type Snapshot } from './adapters/snapshot-store'

const count = z.number().int().nonnegative().safe()
const description = z.string().min(1).max(1500)
export const releaseEvidenceSchema = z.strictObject({
  version: z.literal(1),
  month: z.literal('2026-11'),
  verifiedAt: timestampSchema,
  query: z.strictObject({
    start: z.literal('2026-11-01T03:00:00Z'),
    end: z.literal('2026-12-01T03:00:00Z'),
    tables: z.tuple([z.literal('githubarchive.month.202611'), z.literal('githubarchive.day.20261201')]),
    schemaVerified: z.literal(true),
    estimatedBytes: count,
    availableQuotaBytes: count,
    maximumBytesBilled: count.nullable(),
    maxBytesBilledUnavailable: description.optional(),
    queryDigest: digestSchema,
    exportDigest: digestSchema,
    completeExport: z.literal(true),
    recordCount: count.positive(),
    authorizedBy: z.literal('renanfranca'),
    authorizedAt: timestampSchema,
  }),
  archive: z.strictObject({
    normalizedEvents: count.positive(),
    excludedRecords: count,
    disagreements: z.array(description).min(1),
  }),
  rest: z.strictObject({ reconciledAt: timestampSchema, overlapCount: count }),
  samples: z.array(z.strictObject({
    eventId: z.string().min(1).max(250),
    archiveId: z.string().regex(/^\d+$/),
    type: eventTypeSchema,
    timestamp: timestampSchema,
    url: z.url(),
    comparison: description,
  })).min(1),
  realPr: z.discriminatedUnion('status', [
    z.strictObject({ status: z.literal('verified'), checkedAt: timestampSchema }),
    z.strictObject({ status: z.literal('withheld'), reason: description, checkedAt: timestampSchema, visibility: z.enum(['private', 'deleted', 'inaccessible']) }),
  ]),
  privacy: z.strictObject({
    reviewedAt: timestampSchema,
    reviewedBy: z.literal('renanfranca'),
    confirmedPublic: z.literal(true),
    removedResources: count,
  }),
  approval: z.strictObject({
    by: z.literal('renanfranca'),
    at: timestampSchema,
    novemberDigest: digestSchema,
  }),
  publication: z.strictObject({
    runId: count.positive(),
    commit: z.string().regex(/^[a-f0-9]{40}$/),
    manifestDigest: digestSchema,
    at: timestampSchema,
    url: z.literal('https://renanfranca.github.io/github-timeline/'),
  }).optional(),
})
export type ReleaseEvidence = z.infer<typeof releaseEvidenceSchema>

export function readReleaseEvidence(root: string): unknown {
  try { return JSON.parse(readFileSync(join(root, 'release-evidence.json'), 'utf8')) }
  catch { throw new Error('Release blocked: verified November 2026 GH Archive and REST evidence is missing or unreadable.') }
}

export function validateRelease(snapshot: { manifest: Manifest; events: Snapshot['events'] }, raw: unknown): ReleaseEvidence {
  const parsed = releaseEvidenceSchema.safeParse(raw)
  if (!parsed.success) throw new Error('Release blocked: November 2026 GH Archive schema, complete export, REST reconciliation and maintainer approval evidence required.')
  const evidence = parsed.data
  const { query, archive, rest, approval, publication } = evidence
  if (query.queryDigest !== digest(archiveQuery('2026-11')) ||
      query.estimatedBytes > query.availableQuotaBytes ||
      (query.maximumBytesBilled === null ? !query.maxBytesBilledUnavailable : query.estimatedBytes > query.maximumBytesBilled || query.maximumBytesBilled > query.availableQuotaBytes) ||
      archive.excludedRecords > query.recordCount ||
      query.authorizedAt > evidence.verifiedAt || evidence.verifiedAt > approval.at || rest.reconciledAt > approval.at || evidence.privacy.reviewedAt > approval.at || evidence.realPr.checkedAt > approval.at ||
      publication && publication.at < approval.at) {
    throw new Error('Release blocked: inconsistent query, quota, or approval evidence.')
  }
  if (publication) return evidence

  const november = snapshot.manifest.months.find(entry => entry.month === '2026-11')
  if (!november || november.digest !== approval.novemberDigest) throw new Error('Release blocked: November snapshot does not match the approved evidence.')
  const archiveCoverage = november.coverage.filter(record => record.source === 'gharchive')
  if (!archiveCoverage.some(record => record.from === '2026-11-01' && record.to === '2026-11-30' &&
      record.reasons.includes('archive-declared-full') && record.status !== 'deferred' &&
      record.reasons.every(reason => ['archive-declared-full', 'unsupported-event', 'unsupported-action', 'unverified-resource'].includes(reason)))) {
    throw new Error('Release blocked: complete November archive consultation with resolved gaps required.')
  }
  const restCoverage = november.coverage.filter(record => record.source === 'rest-search')
  const resolvedRest = restCoverage.map(record => record.status === 'partial' &&
    record.reasons.every(reason => reason === 'unverified-resource' || reason === 'search-index-and-default-branch-limits')
    ? { ...record, status: 'consulted' as const } : record)
  if (coverageForMonth(resolvedRest, '2026-11-01', '2026-11-30') !== 'consulted') {
    throw new Error('Release blocked: November REST reconciliation required.')
  }
  const novemberEvents = snapshot.events.filter(event => event.localDate.startsWith('2026-11'))
  const archived = novemberEvents.filter(event => event.sourceRefs.some(ref => ref.source === 'gharchive'))
  const overlap = archived.filter(event => event.sourceRefs.some(ref => ref.source !== 'gharchive'))
  if (archived.length !== archive.normalizedEvents || overlap.length !== rest.overlapCount ||
      evidence.samples.some(sample => !archived.some(event => event.id === sample.eventId && event.type === sample.type &&
        event.timestamp === sample.timestamp && event.url === sample.url &&
        event.sourceRefs.some(ref => ref.source === 'gharchive' && ref.id === sample.archiveId)))) {
    throw new Error('Release blocked: archive counts, overlap, or public sample comparison does not match the snapshot.')
  }
  const prEvents = novemberEvents.filter(event => event.url === 'https://github.com/Rede-ENois/enois-design-system/pull/468')
  if (evidence.realPr.status === 'verified' &&
      (!prEvents.some(event => event.type === 'pr_opened' && event.timestamp === '2026-11-30T12:09:08Z' && event.actor.id === 6011616) ||
       !prEvents.some(event => event.type === 'pr_merged' && event.timestamp === '2026-11-30T12:28:52Z' && event.actor.login === 'melmonfre' && event.relationship === 'accepted_pr'))) {
    throw new Error('Release blocked: independently verified PR #468 actions are missing.')
  }
  if (evidence.realPr.status === 'withheld' && prEvents.length) throw new Error('Release blocked: withheld PR still present in snapshot.')
  return evidence
}

export function recordPublication(store: SnapshotStore, raw: unknown): ReleaseEvidence {
  const evidence = validateRelease(store.validate(), readReleaseEvidence(store.root))
  const publication = releaseEvidenceSchema.shape.publication.unwrap().parse(raw)
  if (store.validatePublic() !== publication.manifestDigest) throw new Error('Publication receipt does not match the validated public manifest')
  if (evidence.publication) return evidence
  const completed = validateRelease(store.validate(), { ...evidence, publication })
  const path = join(store.root, 'release-evidence.json')
  const temporary = path + '.' + process.pid + '.tmp'
  writeFileSync(temporary, serialize(completed), { flag: 'wx' })
  renameSync(temporary, path)
  return completed
}
