import { expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize } from '../../scripts/timeline/synchronize'
import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { profile, json, emptySearchClient } from '../fixtures/public-activity'

it('pauses and resumes missing historical Search slices while daily work and the display floor stay independent', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-history-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    store.update({ recentFrom: '2026-12-20', settled: { 'rest-search': [{ from: '2026-11-01', to: '2026-12-19' }] } })
    const queries: string[] = []
    const client = () => emptySearchClient(queries)
    const run = (day: number, enabled?: string, from?: string) => synchronize(
      new SnapshotStore(root), client(), 'recent', { now: Date.parse('2026-12-' + day + 'T12:00:00Z'), config: { enabled, from } },
    )
    const first = await run(21, 'true', '2020-01-15')
    expect(first.failed).toBe(false)
    expect(first.archiveManual).toBe(true)
    expect(queries).toHaveLength(8)
    expect(queries.slice(4).every(q => q.includes('2026-10-01T03:00:00Z..2026-11-01T02:59:59Z'))).toBe(true)
    queries.length = 0
    const paused = await run(22, 'false', '2020-01-15')
    expect(paused.snapshot.manifest.window).toEqual({ from: '2020-01-15', through: '2026-12-21' })
    expect(queries).toHaveLength(4)
    queries.length = 0
    await run(22, 'true', '2026-11-01')
    expect(queries).toEqual([])
    const resumed = await run(22, 'true', '2020-01-15')
    expect(queries).toHaveLength(4)
    expect(queries.every(q => q.includes('2026-09-01T03:00:00Z..2026-10-01T02:59:59Z'))).toBe(true)
    expect(resumed.snapshot.manifest.recentThrough).toBe('2026-12-21')
    queries.length = 0
    const invalid = await run(23, 'true', '2026-02-30')
    expect(invalid.configError).toContain('TIMELINE_HISTORY_FROM')
    expect(invalid.snapshot.manifest.window).toEqual(resumed.snapshot.manifest.window)
    expect(invalid.snapshot.manifest.recentThrough).toBe('2026-12-22')
    expect(queries).toHaveLength(4)
    const cleared = await run(23)
    expect(cleared.snapshot.manifest.window).toEqual({ from: null, through: '2026-12-22' })
    expect(cleared.snapshot.manifest.collector.settled['rest-search']).toEqual([{ from: '2026-09-01', to: '2026-12-22' }])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('preserves previous Events consultation evidence when historical Search reaches an expired feed window', async () => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-history-coverage-'))
  try {
    const store = new SnapshotStore(root)
    store.initialize()
    const previous = { source: 'rest-events' as const, from: '2026-10-01', to: '2026-10-15',
      status: 'partial' as const, reasons: ['events-capacity-limit', 'unsupported-action'] }
    store.update({ recentFrom: '2026-12-20', coverage: [previous], settled: {
      'rest-search': [{ from: '2026-11-01', to: '2026-12-19' }],
    } })

    const client = new GitHubRest({ transport: async input => {
      const path = new URL(String(input)).pathname
      if (path === '/users/renanfranca') return json(profile)
      if (path.startsWith('/search/')) return json({ total_count: 0, incomplete_results: false, items: [] })
      throw new Error('Expired Events interval should not be requested')
    } })
    const result = await synchronize(store, client, 'recent', { now: Date.parse('2026-12-20T12:00:00Z'), config: { enabled: 'true', from: '2026-10-01' } })
    expect(result.failed).toBe(false)
    const october = result.snapshot.manifest.months.find(month => month.month === '2026-10')
    expect(october?.coverage.filter(record => record.source === 'rest-events')).toEqual([
      previous,
      { source: 'rest-events', from: '2026-10-16', to: '2026-10-31', status: 'partial', reasons: ['events-missed-window', 'events-retention-limit'] },
    ])
    expect(result.snapshot.manifest.collector.settled['rest-events']).toEqual([{ from: '2026-10-01', to: '2026-10-31' }])
  } finally { rmSync(root, { recursive: true, force: true }) }
})
