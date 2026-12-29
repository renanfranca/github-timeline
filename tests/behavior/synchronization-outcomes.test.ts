import { expect, it } from 'vitest'

import { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { synchronize } from '../../scripts/timeline/synchronize'
import { day, syncRouteClient, syncStore, watchEvent } from '../fixtures/sync-harness'
import { temporaryRoots } from '../fixtures/temporary-roots'

const tempRoot = temporaryRoots('timeline-sync-outcomes-')

const now = Date.parse('2026-12-20T12:00:00Z')

const instant = '2026-12-19T12:00:00Z'

it.each([
  [{ enabled: 'maybe' }, 'TIMELINE_HISTORY_ENABLED must be true or false'],
  [{ enabled: 'true' }, 'TIMELINE_HISTORY_FROM is required when history is enabled'],
])(
  'collects recent days without history when the settings are %o',
  async (config, error) => {
    const store = syncStore(tempRoot())

    const result = await synchronize(store, syncRouteClient().client, 'recent', {
      now,
      config,
    })

    expect(result.configError).toBe(error)
    expect([result.failed, result.archiveManual]).toEqual([false, false])
    expect(result.context).toBeDefined()
    expect(result.snapshot.manifest.collector.settled['rest-search']).toEqual([
      { from: '2026-12-19', to: '2026-12-19' },
    ])
  },
)

class ContextlessStore extends SnapshotStore {
  override update(
    update: Parameters<SnapshotStore['update']>[0],
  ): ReturnType<SnapshotStore['update']> {
    if (!update.coverage) throw new Error('Context storage is unavailable')
    return super.update(update)
  }
}

it('keeps the collected days when the context cannot be stored', async () => {
  const store = new ContextlessStore(tempRoot())
  store.initialize()
  const { client } = syncRouteClient({ '*/events/public': [watchEvent('1', instant)] })

  const result = await synchronize(store, client, day('2026-12-19'), { now })

  expect([result.failed, result.context]).toEqual([false, undefined])
  expect(result.snapshot.events.map((event) => event.id)).toEqual(['event:1'])
})

it('recovers the oldest missed days before the newer ones', async () => {
  const store = syncStore(tempRoot())
  const settled = [{ from: '2026-12-12', to: '2026-12-13' }]
  store.update({
    recentFrom: '2026-12-10',
    settled: { 'rest-events': settled, 'rest-search': settled },
  })

  const result = await synchronize(store, syncRouteClient().client, 'recent', { now })

  const recovered = [
    { from: '2026-12-10', to: '2026-12-13' },
    { from: '2026-12-19', to: '2026-12-19' },
  ]
  expect(result.snapshot.manifest.collector.settled).toEqual({
    'rest-events': recovered,
    'rest-search': recovered,
  })
})

it('waits for the moment the feed allowed before asking it again', async () => {
  const store = syncStore(tempRoot())
  const { client, calls } = syncRouteClient()
  const poll = { nextPollAt: now + 1 }

  const result = await synchronize(store, client, day('2026-12-19'), {
    now,
    state: { poll },
  })

  expect(calls.some((call) => call.path.endsWith('/events/public'))).toBe(false)
  expect([result.failed, result.state.poll]).toEqual([true, poll])
})
