import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import type { Capture } from '../../scripts/timeline/adapters/source-store'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'
import { evidence, initializedStore, interruptedAt } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'
import { timelineCommand } from '../fixtures/timeline-command'

const temporaryRoot = temporaryRoots('timeline-evidence-')
const day = { from: '2026-11-30', to: '2026-11-30' }
const record = {
  id: '900',
  payload: {
    body: 'Original text',
    labels: [{ name: 'feature' }],
    values: [null, false, 42.5],
  },
}
const original = evidence({ record, events: [opening()] })
const idsOf = (events: { id: string }[]) => events.map(({ id }) => id).sort()

function storeWithOriginal() {
  const root = temporaryRoot()
  const store = initializedStore(root)
  const first = store.update({ events: [opening()], captures: [original] })
  return { root, store, first }
}

it('stores no evidence when its write is interrupted', () => {
  const store = initializedStore(temporaryRoot())
  const update = { events: [opening()], captures: [original] }

  expect(() => store.update(update, interruptedAt('staged'))).toThrow('interrupted')

  expect(store.recover().sources).toEqual([])
})

it('keeps the first capture of a complete record that arrives again unchanged', () => {
  const { store, first } = storeWithOriginal()

  const repeated = store.update({
    captures: [{ ...original, capturedAt: '2026-12-22T12:00:00Z' }],
  })

  expect(first.sources.map((source) => source.record)).toEqual([record])
  expect(repeated.manifest).toEqual(first.manifest)
  expect(repeated.sources.map((source) => source.record)).toEqual([record])
})

it('keeps every version of a record and rejects one that was altered', () => {
  const { root, store } = storeWithOriginal()
  const objects = join(root, 'source-objects')

  const { sources } = store.update({
    captures: [{ ...original, record: { ...record, extra: true } }],
  })

  const files = readdirSync(objects)
  expect([sources, files].map((list) => list.length)).toEqual([2, 2])
  writeFileSync(join(objects, files[0]), '{}')
  expect(() => store.validate()).toThrow(/digest/i)
})

const opened = opening()
const merged = opening({ id: 'repo:42:pr_merged:7', type: 'pr_merged' })
const other = opening({
  id: 'repo:42:pr_opened:8',
  resource: { number: 8 },
  sourceRefs: [{ source: 'rest-search', id: 'pr_opened:8' }],
})
const shared = { title: 'Shared PR', nested: { body: 'Complete text' } }

// A folder whose commands cannot use the network, with one record shared by two actions.
function offlineProject() {
  const root = temporaryRoot()
  const store = initializedStore(join(root, 'timeline-data'))
  const captures: Capture[] = [
    evidence({ identity: 'pr:7', record: shared, events: [opened, merged] }),
    evidence({ identity: 'pr:8', record: { title: 'Other PR' }, events: [other] }),
  ]
  store.update({ events: [opened, merged, other], captures })
  const offline = join(root, 'offline.mjs')
  writeFileSync(
    offline,
    "globalThis.fetch = () => { throw new Error('Network forbidden') }\n",
  )
  const run = timelineCommand(root, { NODE_OPTIONS: '--import=' + offline })
  const exported = async (...args: string[]) => {
    const { stdout } = await run('export', ...args)
    return JSON.parse(stdout) as {
      records: { record: unknown }[]
      events: { id: string }[]
    }
  }
  return { store, run, exported }
}

it('exports a complete record by the date of its action, without the network', async () => {
  const { exported } = offlineProject()

  const { records } = await exported('--month', '2026-11')

  expect(records.map((entry) => entry.record)).toContainEqual(shared)
})

it('stops exporting a record shared with a removed action without deleting it', async () => {
  const { store, run, exported } = offlineProject()
  store.remove(opened.id)
  await run('rebuild')

  const { records, events } = await exported('--date', '2026-11-30')

  expect(records.map((entry) => entry.record)).toEqual([{ title: 'Other PR' }])
  expect(idsOf(events)).toEqual(idsOf([merged, other]))
  expect(store.validate().sources).toHaveLength(2)
  expect(idsOf(store.validate().events)).toEqual(idsOf([merged, other]))
})

it('keeps recovered evidence, and actions without evidence, after rebuilding', () => {
  const store = initializedStore(temporaryRoot())
  const star = opening({
    id: 'event:999',
    type: 'star',
    resource: {},
    subject: 'Starred example/project',
    url: 'https://github.com/example/project',
    sourceRefs: [{ source: 'rest-events', id: '999' }],
  } as Partial<TimelineEvent>)
  const recovery = evidence({ kind: 'later-recovery', events: [opened] })
  store.update({ events: [opened, star], captures: [recovery] })
  store.validate()

  const rebuilt = store.rebuild()

  const exported = store.export(day)
  expect(idsOf(rebuilt.events)).toEqual(idsOf([opened, star]))
  expect(Object.keys(exported).sort()).toEqual(['events', 'from', 'records', 'to'])
  expect(idsOf(exported.events)).toEqual(idsOf([opened, star]))
  expect(exported.records.map(({ provenance }) => provenance)).toEqual([
    [expect.objectContaining({ kind: 'later-recovery', logicalIds: [opened.id] })],
  ])
})
