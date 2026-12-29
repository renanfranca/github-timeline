import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'
import { importHistory } from '../../scripts/timeline/import-history'
import { opening } from '../fixtures/activity'
import { archivedStar, coverageOf, importLines } from '../fixtures/archive-import'
import { json, maintainer, pr, profile } from '../fixtures/public-activity'
import { initializedStore } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-archive-memory-')
const month = '2026-11'

function archivedPull(
  id: string,
  pullRequest: Record<string, unknown>,
  action = 'opened',
): string {
  return JSON.stringify(
    archivedStar({
      id,
      type: 'PullRequestEvent',
      created_at: pr.created_at,
      payload: { action, number: 7, pull_request: { number: 7, ...pullRequest } },
    }),
  )
}

it('does not accept again an action that was removed', async () => {
  const { store, run } = importLines(temporaryRoot(), [JSON.stringify(archivedStar())], {
    month,
  })
  const { snapshot, ...first } = await run()
  store.remove(snapshot.events[0].id)

  const { snapshot: after, ...replay } = await run()

  expect(first).toEqual({ accepted: 1, excluded: 0, failed: false })
  expect(replay).toEqual({ accepted: 0, excluded: 1, failed: false })
  expect(after.sources.map((source) => source.suppressed)).toEqual([true])
})

it('uses the actions already imported to explain a poorer record of the same action', async () => {
  const lines = [archivedPull('101', pr), archivedPull('102', {})]

  const { snapshot, ...result } = await importLines(temporaryRoot(), lines, {
    month,
  }).run()

  expect(result).toEqual({ accepted: 2, excluded: 0, failed: false })
  expect(snapshot.events.map(({ id }) => id)).toEqual(['repo:42:pr_opened:7'])
  expect(coverageOf(snapshot)?.reasons).toEqual(['archive-declared-full'])
})

it('stores the details that a record needed', async () => {
  const path = '/repos/example/project/pulls/7'
  const run = importLines(temporaryRoot(), [archivedPull('101', {})], {
    month,
    details: { [path]: pr },
  })

  const { snapshot } = await run.run()

  expect(snapshot.sources.map(({ identity, kind }) => [identity, kind])).toContainEqual([
    path,
    'detail',
  ])
})

it.each(['opened', 'closed'])(
  'keeps the first description of a pull request that was %s',
  async (action) => {
    const root = temporaryRoot()
    const importTitle = async (title: string): Promise<string> => {
      const pullRequest = { ...pr, merged: true, title }
      const lines = [archivedPull('101', pullRequest, action)]
      const { snapshot } = await importLines(root, lines, { month }).run()
      return snapshot.events[0].subject
    }

    const titles = [await importTitle('First'), await importTitle('Second')]

    expect(titles).toEqual(['First', 'First'])
  },
)

it('keeps the action that another run stored while the import was running', async () => {
  const root = temporaryRoot()
  const store = initializedStore(join(root, 'data'))
  const file = join(root, 'events.ndjson')
  writeFileSync(file, archivedPull('101', { ...pr, title: 'Imported' }))
  const stored = opening({
    subject: 'Stored',
    sourceRefs: [{ source: 'gharchive', id: '101' }],
  })
  const client = new GitHubRest({
    transport: () => {
      store.update({ events: [stored] })
      return Promise.resolve(json(profile))
    },
  })

  const { snapshot } = await importHistory(store, client, file, month)

  expect(snapshot.events.map(({ subject }) => subject)).toEqual(['Stored'])
})

it('recognizes the subject by the login when the archive has no actor number', async () => {
  const actor = { id: null, login: 'RenanFranca' }
  const lines = [JSON.stringify(archivedStar({ actor }))]

  const { accepted } = await importLines(temporaryRoot(), lines, { month }).run()

  expect(accepted).toBe(1)
})

it.each([
  ['a record that is not an object', [1]],
  ['no actor', archivedStar({ actor: undefined })],
  ['a time that does not exist', archivedStar({ created_at: 'yesterday' })],
])('fails a declared month that has %s', async (_, record) => {
  const lines = [JSON.stringify(record)]

  const { snapshot, ...result } = await importLines(temporaryRoot(), lines, {
    month,
  }).run()

  expect(result).toEqual({ accepted: 0, excluded: 1, failed: true })
  expect(coverageOf(snapshot)?.reasons).toEqual([
    'archive-declared-incomplete',
    'archive-invalid-or-failed-record',
  ])
})

it('tells what is missing in a record to retry', async () => {
  const lines = [archivedPull('101', { ...pr, user: maintainer })]

  const { snapshot } = await importLines(temporaryRoot(), lines, { month }).run()

  expect(snapshot.sources.map(({ gaps, retryable }) => [gaps, retryable])).toEqual([
    [['unverified-resource'], true],
  ])
})

it.each([
  ['the first day of the supported schema', '2015-01-01T12:00:00Z', 1],
  ['the last day before it', '2014-12-31T12:00:00Z', 0],
])('accepts a sample from %s: %s', async (_, timestamp, accepted) => {
  const line = JSON.stringify(archivedStar({ created_at: timestamp }))

  const { snapshot, ...result } = await importLines(temporaryRoot(), [line]).run()

  expect(result).toEqual({ accepted, excluded: 1 - accepted, failed: !accepted })
  expect(snapshot.manifest.months).toHaveLength(accepted)
})
