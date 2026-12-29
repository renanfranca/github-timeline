import { expect, it } from 'vitest'
import { temporaryRoots } from '../fixtures/temporary-roots'
import { maintainer, pr, renan } from '../fixtures/public-activity'
import { opening } from '../fixtures/activity'
import { archivedStar, importLines } from '../fixtures/archive-import'

const root = temporaryRoots('timeline-archive-records-')
const line = (record: object) => JSON.stringify(record)
const declared = (records: object[], options: Parameters<typeof importLines>[2] = {}) =>
  importLines(root(), records.map(line), { month: '2026-11', ...options })

it.each([
  ['another id with the subject login', { id: 99, login: 'renanfranca' }],
  ['another login without an id', { login: 'someone-else' }],
  ['a login that is not text', { login: 42 }],
])(
  'excludes an archived action by an actor with %s without storing it',
  async (_, actor) => {
    const result = await declared([archivedStar({ actor })]).run()

    expect(result.failed).toBe(false)
    expect(result.excluded).toBe(1)
    expect(result.snapshot.events).toEqual([])
    expect(result.snapshot.sources).toEqual([])
  },
)

it('stores nothing for an archived action outside the declared month', async () => {
  const result = await declared([
    archivedStar({ created_at: '2026-12-01T03:00:00Z' }),
  ]).run()

  expect(result.snapshot.sources).toEqual([])
})

it('stores an imported action unsuppressed under its archive id, or as unresolved without one', async () => {
  const { snapshot } = await declared([
    archivedStar({ id: 100 }),
    archivedStar({ id: undefined, created_at: '2026-11-02T12:00:00Z' }),
  ]).run()

  expect(
    snapshot.sources
      .map((source) => [source.identity, source.suppressed ?? false])
      .sort(),
  ).toEqual([
    ['100', false],
    ['unresolved', false],
  ])
})

it.each([
  [{ version: 1 }, 1],
  [{ schemaVersion: 1 }, 1],
  [{ schemaVersion: 2 }, 0],
])(
  'accepts only archive records of the supported schema (%o)',
  async (schema, accepted) => {
    const result = await declared([archivedStar(schema)]).run()

    expect(result.accepted).toBe(accepted)
  },
)

it('does not compare the commits of an archived push', async () => {
  const push = archivedStar({
    type: 'PushEvent',
    payload: { ref: 'refs/heads/main', before: 'a'.repeat(40), head: 'b'.repeat(40) },
  })

  const { run, requests } = declared([push])
  await run()

  expect(requests().filter((path) => path.includes('/compare/'))).toEqual([])
})

it('counts an archived action that yields no activity as excluded', async () => {
  const result = await declared([archivedStar({ type: 'UnsupportedEvent' })]).run()

  expect(result.excluded).toBe(1)
})

it('fails a declared month when a closed pull request cannot be told merged or not', async () => {
  const closed = archivedStar({
    type: 'PullRequestEvent',
    created_at: pr.merged_at,
    payload: {
      action: 'closed',
      pull_request: { number: 7, title: pr.title, user: renan },
    },
  })
  const details = {
    '/repos/example/project/pulls/7': { ...pr, merged_at: '2026-11-30T13:00:00Z' },
  }

  const result = await declared([closed], { details }).run()

  expect(result.failed).toBe(true)
  expect(result.snapshot.manifest.collector.settled.gharchive).toBeUndefined()
})

it('accepts archived actions from January 2015 onward', async () => {
  const result = await importLines(root(), [
    line(archivedStar({ created_at: '2015-01-15T12:00:00Z' })),
  ]).run()

  expect(result.accepted).toBe(1)
})

it('keeps an unverifiable action of the subject available for a later attempt', async () => {
  const opened = archivedStar({
    type: 'PullRequestEvent',
    created_at: pr.created_at,
    payload: { action: 'opened', pull_request: { ...pr, user: maintainer } },
  })

  const { snapshot } = await declared([opened]).run()

  expect(snapshot.sources.map((source) => source.retryable)).toEqual([true])
})

it('refuses a declared month before 2015', async () => {
  const outcome = importLines(root(), [], { month: '2014-12' }).run()

  await expect(outcome).rejects.toThrow(
    'Pre-2015 archive schema requires separate verification',
  )
})

it('accepts January 2015 as a declared month', async () => {
  const outcome = await importLines(root(), [], { month: '2015-01' }).run()

  expect(outcome.failed).toBe(false)
})

it.each([
  ['a failed import without activity', ['{"truncated"'], '2026-11', false],
  [
    'a failed import with activity',
    [line(archivedStar()), '{"truncated"'],
    '2026-11',
    true,
  ],
  ['a complete import of an empty month', [], '2026-10', true],
])(
  'updates the publication time only for useful results: %s',
  async (_, lines, month, updated) => {
    const { snapshot } = await importLines(root(), lines, { month }).run()

    expect(snapshot.manifest.lastUpdated !== null).toBe(updated)
  },
)

it('fails an import whose action conflicts with a stored one', async () => {
  const { store, run } = declared([archivedStar()])
  store.update({
    events: [opening({ sourceRefs: [{ source: 'rest-events', id: '100' }] })],
  })

  const result = await run()

  expect(result.failed).toBe(true)
})
