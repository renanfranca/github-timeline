import { expect, it } from 'vitest'
import { temporaryRoots } from '../fixtures/temporary-roots'
import { maintainer, pr, profile } from '../fixtures/public-activity'
import { archivedStar, importLines, coverageOf } from '../fixtures/archive-import'

const root = temporaryRoots('timeline-archive-limits-')
const line = (record: object) => JSON.stringify(record)

it('declares a month incomplete when the archive holds a truncated line', async () => {
  const { run } = importLines(root(), [line(archivedStar()), '{"truncated"'], {
    month: '2026-11',
  })

  const { snapshot } = await run()

  expect(coverageOf(snapshot)).toMatchObject({
    status: 'partial',
    reasons: ['archive-declared-incomplete', 'archive-invalid-record'],
  })
  expect(snapshot.manifest.collector.settled.gharchive).toBeUndefined()
})

it('fails a declared month when an action of the subject cannot be verified', async () => {
  const opened = {
    ...archivedStar(),
    type: 'PullRequestEvent',
    created_at: pr.created_at,
    payload: { action: 'opened', pull_request: { ...pr, user: maintainer } },
  }
  const { run } = importLines(root(), [line(opened)], { month: '2026-11' })

  const result = await run()

  expect(result.failed).toBe(true)
  expect(result.excluded).toBe(1)
  expect(coverageOf(result.snapshot)?.reasons).toEqual([
    'archive-declared-incomplete',
    'archive-invalid-or-failed-record',
  ])
  expect(result.snapshot.manifest.collector.settled.gharchive).toBeUndefined()
})

it.each([
  ['id', { id: 99 }],
  ['login', { login: 'someone-else' }],
  ['creation date', { created_at: '2014-01-01T00:00:00Z' }],
])('refuses to import when the account has another %s', async (_, difference) => {
  const { store, run } = importLines(root(), [line(archivedStar())], {
    month: '2026-11',
    account: { ...profile, ...difference },
  })

  await expect(run()).rejects.toThrow('GitHub account identity mismatch')

  expect(store.recover().events).toEqual([])
})

it('keeps the complete original record of an imported action', async () => {
  const star = archivedStar()
  const { run } = importLines(root(), [line(star)], { month: '2026-11' })

  const { snapshot } = await run()

  expect(
    snapshot.sources.map((source) => [source.identity, source.day, source.record]),
  ).toEqual([['100', '2026-11-01', star]])
})

it.each([
  ['a non public record', { public: false }],
  ['a private repository', { repo: { id: 42, name: 'example/project', private: true } }],
  [
    'an internal repository',
    { repo: { id: 42, name: 'example/project', visibility: 'internal' } },
  ],
])('never stores an archived action from %s', async (_, privacy) => {
  const { run, requests } = importLines(root(), [line(archivedStar(privacy))], {
    month: '2026-11',
  })

  const result = await run()

  expect(result.excluded).toBe(1)
  expect(result.snapshot.events).toEqual([])
  expect(result.snapshot.sources).toEqual([])
  expect(requests()).toEqual(['/users/renanfranca'])
  expect(coverageOf(result.snapshot)?.reasons).toEqual([
    'archive-declared-full',
    'unverified-resource',
  ])
})

it.each([
  ['the last local second of the declared month', '2026-12-01T02:59:59Z', '2026-11', 1],
  [
    'the first local second after the declared month',
    '2026-12-01T03:00:00Z',
    '2026-11',
    0,
  ],
  ['a day before the supported archive schema', '2014-12-31T12:00:00Z', undefined, 0],
])(
  'accepts an archived action only within its period: %s',
  async (_, timestamp, month, accepted) => {
    const { run } = importLines(root(), [line(archivedStar({ created_at: timestamp }))], {
      month,
    })

    const result = await run()

    expect(result.accepted).toBe(accepted)
    expect(result.failed).toBe(accepted === 0)
  },
)
