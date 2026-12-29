import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { synchronize } from '../../scripts/timeline/synchronize'
import { reply } from '../fixtures/github-routes'
import { renan } from '../fixtures/public-activity'
import { syncRouteClient, syncStore } from '../fixtures/sync-harness'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-public-evidence-capture-')

it('captures a historically public action with its complete original record without current repository access', async () => {
  const root = temporaryRoot()
  const store = syncStore(root)
  const raw = {
    id: '990',
    type: 'IssuesEvent',
    actor: renan,
    repo: { id: 42, name: 'example/project' },
    created_at: '2026-12-19T12:00:00Z',
    public: true,
    payload: {
      action: 'opened',
      issue: {
        number: 8,
        user: renan,
        title: 'Contact public@example.test',
        body: 'Original description',
        labels: [{ name: 'help' }],
      },
    },
  }
  const { client, calls } = syncRouteClient({
    '*/events/public': [raw],
    '/repos/*': reply(503),
  })

  const result = await synchronize(store, client, 'recent', {
    now: Date.parse('2026-12-20T12:00:00Z'),
  })
  expect(result.failed).toBe(false)
  expect(result.snapshot.events.map((event) => event.subject)).toEqual([
    'Contact public@example.test',
  ])
  expect(result.snapshot.sources.map((source) => source.record)).toEqual([raw])
  expect(calls.filter(({ path }) => path.includes('/issues/'))).toEqual([])
})

it('preserves original numeric precision in public evidence while processing other valid records', async () => {
  const root = temporaryRoot()
  const store = syncStore(root)
  const raw = {
    id: '990',
    type: 'WatchEvent',
    actor: renan,
    repo: { id: 42, name: 'example/project' },
    created_at: '2026-12-19T12:00:00Z',
    payload: { action: 'started' },
  }
  const exact = JSON.stringify(raw).replace(
    '"action":"started"',
    '"action":"started","large":9007199254740993,"fraction":0.123456789012345678901,"__proto__":{"value":true}',
  )
  const client = syncRouteClient({
    '*/events/public': new Response(
      '[' + exact + ',' + JSON.stringify({ ...raw, id: '991' }) + ']',
    ),
  }).client
  const result = await synchronize(store, client, 'recent', {
    now: Date.parse('2026-12-20T12:00:00Z'),
  })
  expect(result.failed).toBe(false)
  expect(result.snapshot.events).toHaveLength(2)
  const source = result.snapshot.sources.find((capture) => capture.identity === '990')!
  const bytes = readFileSync(
    join(root, 'source-objects', source.digest + '.json'),
    'utf8',
  )
  expect(bytes).toContain('9007199254740993')
  expect(bytes).toContain('0.123456789012345678901')
  expect(bytes).toContain('"__proto__"')
})
