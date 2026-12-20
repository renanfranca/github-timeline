import { expect, it } from 'vitest'
import { emptyManifest } from '../../src/timeline/dataset'
import { validateRelease, type ReleaseEvidence } from '../../scripts/timeline/release'
import { digest, SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { archiveQuery } from '../../scripts/timeline/adapters/gharchive'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, cpSync, symlinkSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { opening } from '../fixtures/activity'

it('blocks initial release when evidence is missing or the archive verification is incomplete', () => {
  const snapshot = { manifest: emptyManifest, events: [] }
  expect(() => validateRelease(snapshot, undefined)).toThrow(/November 2026/)
  expect(() => validateRelease(snapshot, { month: '2026-11', exportComplete: false })).toThrow()
})

it('scopes approval to the actual November object and records a receipt for the exact public manifest before allowing later removals', () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-release-'))
  try {
    const event = opening({
      sourceRefs: [{ source: 'gharchive', id: '900' }, { source: 'rest-search', id: 'pr:7:opened' }],
    })
    const store = new SnapshotStore(join(root, 'timeline-data'))
    store.initialize()
    const snapshot = store.update({ events: [event], coverage: [
      { source: 'gharchive', from: '2026-11-01', to: '2026-11-30', status: 'consulted', reasons: ['archive-declared-full'] },
      { source: 'rest-search', from: '2026-11-01', to: '2026-11-30', status: 'consulted', reasons: [] },
    ] })
    const hash = snapshot.manifest.months[0].digest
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
      approval: { by: 'renanfranca', at: '2026-12-20T02:00:00Z', novemberDigest: hash },
    }
    expect(() => validateRelease(snapshot, { ...evidence, approval: { ...evidence.approval, novemberDigest: 'd'.repeat(64) } })).toThrow()
    expect(() => validateRelease(snapshot, evidence)).not.toThrow()
    const sampleOnly = { ...snapshot, manifest: { ...snapshot.manifest, months: snapshot.manifest.months.map(month => ({
      ...month, coverage: month.coverage.map(record => record.source === 'gharchive' ? { ...record, status: 'partial' as const, reasons: ['archive-sample-only'] } : record),
    })) } }
    expect(() => validateRelease(sampleOnly, evidence)).toThrow(/archive consultation/)
    expect(() => validateRelease({ manifest: emptyManifest, events: [] }, evidence)).toThrow()
    expect(() => validateRelease(snapshot, { ...evidence, approval: { ...evidence.approval, manifestDigest: 'c'.repeat(64) } })).toThrow()
    const changed = store.update({
      checkpoints: { 'rest-search': '2026-12-20T12:00:00Z' },
      events: [opening({ resource: { number: 8 }, timestamp: '2026-12-01T12:00:00Z', localDate: '2026-12-01', url: 'https://github.com/example/project/pull/8' })],
    })
    expect(() => validateRelease(changed, evidence)).not.toThrow()
    const evidencePath = join(store.root, 'release-evidence.json')
    writeFileSync(evidencePath, JSON.stringify(evidence))
    const source = process.cwd()
    for (const directory of ['scripts', 'src']) cpSync(join(source, directory), join(root, directory), { recursive: true })
    copyFileSync(join(source, 'package.json'), join(root, 'package.json'))
    symlinkSync(join(source, 'node_modules'), join(root, 'node_modules'))
    writeFileSync(join(root, '.gitignore'), 'node_modules\nremote.git\ndocs/public/data\nartifact\noutput\nsummary\ntimeline-data/.lock\n')
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
    git('init', '-b', 'main')
    git('config', 'user.name', 'Test')
    git('config', 'user.email', 'test@example.test')
    git('add', '.')
    git('commit', '-m', 'approved snapshot')
    git('init', '--bare', join(root, 'remote.git'))
    git('remote', 'add', 'origin', join(root, 'remote.git'))
    git('push', 'origin', 'main')
    const output = join(root, 'output')
    const summary = join(root, 'summary')
    const persist = () => execFileSync('bash', [join(source, 'scripts/timeline/persist-snapshot.sh'), '1'], {
      cwd: root, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary }, stdio: ['ignore', 'pipe', 'pipe'],
    })
    persist()
    expect(readFileSync(output, 'utf8')).toContain('eligible=true')
    expect(readFileSync(output, 'utf8')).toContain('acquisition=1')
    const deployedCommit = git('rev-parse', 'HEAD')
    expect(readFileSync(output, 'utf8')).toContain('commit=' + deployedCommit)
    const target = join(root, 'docs/public/data')
    store.prepare(target)
    const artifact = join(root, 'artifact/data')
    cpSync(target, artifact, { recursive: true })
    const manifestDigest = digest(readFileSync(join(artifact, 'manifest.json')))
    expect(store.validatePublic(artifact)).toBe(manifestDigest)
    const cli = join(process.cwd(), 'scripts/timeline/cli.ts')
    const tsx = join(process.cwd(), 'node_modules/tsx/dist/cli.mjs')
    const record = (hash: string) => execFileSync(process.execPath, [tsx, cli, 'record-publication',
      '--run-id', '71', '--commit', deployedCommit, '--manifest-digest', hash,
      '--at', '2026-12-20T03:00:00Z', '--url', 'https://renanfranca.github.io/github-timeline/',
    ], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    expect(() => record('f'.repeat(64))).toThrow()
    expect(JSON.parse(readFileSync(evidencePath, 'utf8')).publication).toBeUndefined()
    record(manifestDigest)
    const receipt = JSON.parse(readFileSync(evidencePath, 'utf8'))
    expect(receipt.publication).toEqual({ runId: 71, commit: deployedCommit, manifestDigest, at: '2026-12-20T03:00:00Z', url: 'https://renanfranca.github.io/github-timeline/' })
    git('add', 'timeline-data/release-evidence.json')
    git('commit', '-m', 'record simulated successful deployment')
    git('push', 'origin', 'main')
    store.remove(event.id)
    expect(() => validateRelease(store.validate(), receipt)).not.toThrow()
    writeFileSync(output, '')
    persist()
    expect(readFileSync(output, 'utf8')).toContain('eligible=true')
    expect(git('rev-parse', 'origin/main')).toBe(git('rev-parse', 'HEAD'))
    expect(store.validate().events.some(row => row.id === event.id)).toBe(false)
  } finally { rmSync(root, { recursive: true, force: true }) }
}, 15000)
