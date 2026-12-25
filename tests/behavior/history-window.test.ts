import { expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { eligibleDay } from '../../src/timeline/calendar'
import { opening } from '../fixtures/activity'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-test-')

it('projects only visible dates, verifies boundary digests and restores hidden rows from canonical storage', () => {
  const root = temporaryRoot()
  const store = new SnapshotStore(root, () => '2026-12-20T13:00:00Z')
  store.initialize()
  const days = ['2026-11-30', '2026-12-01', '2026-12-15', '2026-12-19', '2026-12-20']
  const events = days.map((day, index) => opening({
    id: 'repo:42:pr_opened:' + (index + 1), resource: { number: index + 1 },
    timestamp: day + 'T12:00:00Z', localDate: day,
    sourceRefs: [{ source: 'rest-search', id: 'pr_opened:' + (index + 1) }],
  }))
  const original = store.update({ events, coverage: [
    { source: 'rest-search', from: '2026-11-01', to: '2026-12-20', status: 'consulted', reasons: [] },
  ] })
  store.update({ window: { from: '2026-12-15', through: '2026-12-19' } })
  const target = join(root, 'public')
  store.prepare(target)
  const manifest = JSON.parse(readFileSync(join(target, 'manifest.json'), 'utf8'))
  expect(manifest.window).toEqual({ from: '2026-12-15', through: '2026-12-19' })
  expect(manifest.months).toHaveLength(1)
  expect(manifest.months[0]).toMatchObject({ month: '2026-12', count: 2, coverage: [
    { from: '2026-12-15', to: '2026-12-19', status: 'consulted' },
  ] })
  expect(readdirSync(join(target, '2026'))).toEqual(['2026-12.json'])
  const path = join(target, '2026/2026-12.json')
  const bytes = readFileSync(path)
  expect(JSON.parse(bytes.toString()).events.map((event: { localDate: string }) => event.localDate)).toEqual(['2026-12-19', '2026-12-15'])
  expect(store.validatePublic(target)).toMatch(/^[a-f0-9]{64}$/)
  expect(store.validate().manifest.months).toEqual(original.manifest.months)
  writeFileSync(path, bytes.toString() + ' ')
  expect(() => store.validatePublic(target)).toThrow()
  store.prepare(target)
  writeFileSync(join(target, '2026/2026-11.json'), '{}')
  expect(() => store.validatePublic(target)).toThrow()
  store.update({ window: { from: null, through: '2026-12-19' } })
  store.prepare(target)
  const november = JSON.parse(readFileSync(join(target, '2026/2026-11.json'), 'utf8'))
  const canonical = JSON.parse(readFileSync(join(root, 'objects', original.manifest.months[1].digest + '.json'), 'utf8'))
  expect(canonical.version).toBe(1)
  expect(november).toEqual({ ...canonical, version: 2 })
  expect(store.validate().events).toHaveLength(5)
  expect(store.validatePublic(target)).toMatch(/^[a-f0-9]{64}$/)
})

it('reports invalid history settings through the real CLI without replacing the last valid view', async () => {
  const root = temporaryRoot()
  const fixed = '2026-12-20T12:00:00Z'
  const store = new SnapshotStore(join(root, 'timeline-data'), () => fixed)
  store.initialize()
  const through = eligibleDay(fixed)
  const range = { from: through, to: through }
  const valid = store.update({
    recentFrom: through, settled: { 'rest-events': [range], 'rest-search': [range] },
    window: { from: '2013-11-22', through }, recentEligible: through,
  })
  const cli = join(process.cwd(), 'scripts/timeline/cli.ts')
  const tsx = join(process.cwd(), 'node_modules/tsx/dist/cli.mjs')
  const clockFile = join(root, 'clock.mjs')
  writeFileSync(clockFile, `Date.now = () => Date.parse('${fixed}')\nglobalThis.fetch = () => { throw new Error('Network forbidden in fixture') }\n`)
  const run = (enabled: string, from: string) => promisify(execFile)(process.execPath, ['--import', clockFile, tsx, cli, 'sync', '--recent'], {
    cwd: root, env: { ...process.env, NODE_OPTIONS: '--import=' + clockFile, TIMELINE_HISTORY_ENABLED: enabled, TIMELINE_HISTORY_FROM: from },
  })
  for (const [enabled, from, diagnostic] of [
    ['yes', '', 'TIMELINE_HISTORY_ENABLED'],
    ['true', '', 'TIMELINE_HISTORY_FROM'],
    ['false', '2013-11-21', 'TIMELINE_HISTORY_FROM'],
    ['false', '9999-12-31', 'TIMELINE_HISTORY_FROM'],
  ]) {
    await expect(run(enabled, from)).rejects.toMatchObject({ code: 3, stderr: expect.stringContaining(diagnostic) })
    expect(store.validate().manifest).toEqual(valid.manifest)
  }
  await run('false', '')
  expect(store.validate().manifest.window).toEqual({ from: null, through })
  expect(store.validate().manifest.collector).toEqual(valid.manifest.collector)
})
