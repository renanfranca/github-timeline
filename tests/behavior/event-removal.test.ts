import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'
import { read } from '../fixtures/context-store'
import { initializedStore, interruptedAt } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'
import { timelineCommand } from '../fixtures/timeline-command'

const temporaryRoot = temporaryRoots('timeline-removal-')
const selected = opening({
  sourceRefs: [
    { source: 'rest-events', id: '900' },
    { source: 'rest-search', id: 'pr_opened:7' },
  ],
})
const merge = opening({ type: 'pr_merged', id: 'repo:42:pr_merged:7' })
const other = opening({
  id: 'repo:43:pr_opened:7',
  repository: { id: 43, name: 'example/other' },
  url: 'https://github.com/example/other/pull/7',
  sourceRefs: [{ source: 'rest-search', id: 'pr_opened:7' }],
})
const coverage = {
  source: 'rest-search' as const,
  from: '2026-11-01',
  to: '2026-11-30',
  status: 'consulted' as const,
  reasons: [],
}
const idsOf = (events: { id: string }[]) => events.map(({ id }) => id).sort()

function projectWithActions() {
  const root = temporaryRoot()
  const store = initializedStore(join(root, 'timeline-data'))
  const before = store.update({ events: [selected, merge, other], coverage: [coverage] })
  const run = timelineCommand(root)
  return {
    store,
    before,
    target: join(root, 'public'),
    remove: (id: string) => run('remove', '--id', id),
    manifest: () => readFileSync(join(store.root, 'manifest.json'), 'utf8'),
  }
}

it('removes exactly one action through the command line and keeps the coverage', async () => {
  const { store, before, remove, manifest } = projectWithActions()

  await remove(selected.id)

  const { events, manifest: after } = store.validate()
  expect(idsOf(events)).toEqual(idsOf([merge, other]))
  expect(after.months[0]).toMatchObject({ count: 2, coverage: [coverage] })
  expect(after.months[0].digest).not.toBe(before.manifest.months[0].digest)
  expect(manifest()).not.toContain(selected.id)
})

it('changes nothing when the action was already removed, is unknown or arrives again', async () => {
  const { store, remove, manifest } = projectWithActions()
  await remove(selected.id)
  const removed = manifest()

  await remove(selected.id)
  await expect(remove('unknown')).rejects.toThrow(/unknown/i)
  const replay = new SnapshotStore(store.root).update({ events: [selected, other] })

  expect(idsOf(replay.events)).toEqual(idsOf([merge, other]))
  expect(manifest()).toBe(removed)
})

it('publishes neither the removed action nor the record of its removal', async () => {
  const { store, target, remove } = projectWithActions()
  await remove(selected.id)

  store.prepare(target)

  expect(JSON.stringify(read(target, 'manifest.json'))).not.toContain('exclusions')
  expect(JSON.stringify(read(target, '2026/2026-11.json'))).not.toContain(selected.id)
})

it('removes nothing when it is interrupted before its change is stored', () => {
  const store = initializedStore(temporaryRoot())
  store.update({ events: [selected] })

  expect(() => store.remove(selected.id, interruptedAt('staged'))).toThrow('interrupted')

  const { events, manifest } = store.recover()
  expect(events).toEqual([selected])
  expect(manifest.collector.exclusions).toEqual([])
})

it('removes the action when it is interrupted after its change is stored', () => {
  const store = initializedStore(temporaryRoot())
  store.update({ events: [selected] })

  expect(() => store.remove(selected.id, interruptedAt('committed'))).toThrow(
    'interrupted',
  )

  const { events, manifest } = store.recover()
  expect(events).toEqual([])
  expect(manifest.collector.exclusions.length).toBeGreaterThan(0)
  expect(store.update({ events: [selected] }).events).toEqual([])
})

const sha = 'a'.repeat(40)
const commit = (repository: number, name: string) =>
  opening({
    id: `repo:${repository}:commit:${sha}`,
    type: 'commit',
    repository: { id: repository, name },
    resource: { sha },
    url: `https://github.com/${name}/commit/${sha}`,
    sourceRefs: [{ source: 'rest-search', id: 'commit:' + sha }],
  })
const push = (number: string) =>
  opening({
    id: 'event:' + number,
    type: 'push',
    resource: { ref: 'refs/heads/main', head: sha },
    sourceRefs: [{ source: 'rest-events', id: number }],
  })
const archived = (event: TimelineEvent): TimelineEvent => ({
  ...event,
  sourceRefs: [{ source: 'gharchive', id: event.sourceRefs[0].id }],
})

it('removes a commit from its repository only and a push from its occurrence only', () => {
  const root = temporaryRoot()
  const store = initializedStore(root)
  const [removedCommit, otherCommit] = [
    commit(42, 'example/project'),
    commit(43, 'example/other'),
  ]
  const [removedPush, otherPush] = [push('900'), push('901')]
  store.update({ events: [removedCommit, otherCommit, removedPush, otherPush] })
  store.remove(removedCommit.id)
  store.remove(removedPush.id)

  const { events } = new SnapshotStore(root).update({
    events: [archived(removedCommit), archived(removedPush), otherCommit, otherPush],
  })

  expect(idsOf(events)).toEqual(idsOf([otherCommit, otherPush]))
})
