import { expect, it } from 'vitest'

import type { Snapshot } from '../../scripts/timeline/adapters/snapshot-store'
import { backfillContext } from '../../scripts/timeline/context'
import { captureContext } from '../../scripts/timeline/context-capture'
import { repositoryHash } from '../../scripts/timeline/repository-identity'
import type { TimelineEvent } from '../../src/timeline/events'
import {
  clientFor,
  issues,
  newStore,
  now,
  replies,
  second,
} from '../fixtures/backfill-replies'
import { action, project } from '../fixtures/context-activity'
import { reply, type Routes } from '../fixtures/github-routes'

const pendingOf = ({ manifest }: Snapshot): unknown =>
  manifest.context?.pendingRepositories

it('fails the backfill when only a resource stays pending', async () => {
  const failing = { '/repos/example/project/issues/3': reply(500) }
  const { client } = clientFor({ ...replies, ...failing })

  const { exitCode, summary } = await backfillContext(
    newStore(issues),
    client,
    undefined,
    now,
  )

  expect([exitCode, summary.pending, summary.repositories.pending]).toEqual([2, 1, 0])
})

it('fails the backfill when only a repository stays pending', async () => {
  const star = action('star', {} as TimelineEvent['resource'])
  const { asked, client } = clientFor({ '/repos/example/project': reply(500) })

  const { exitCode, summary } = await backfillContext(
    newStore([star]),
    client,
    undefined,
    now,
  )

  expect([exitCode, summary.pending, summary.repositories.pending]).toEqual([2, 0, 1])
  expect(new Set(asked())).toEqual(new Set(['/repos/example/project']))
})

it('remembers pending work only when asked and when there is some', async () => {
  const store = newStore(issues)
  const { events } = store.read()
  const capture = async (answers: Routes, recordPending: boolean) => {
    const options = { events, repositories: [project], recordPending, now }
    const { client } = clientFor(answers)
    return (await captureContext(store, store.read(), client, options)).snapshot
  }
  const failing = { '/repos/example/second': reply(500) }

  expect(
    (await capture({ ...replies, ...failing }, false)).manifest.context,
  ).toBeUndefined()
  expect(pendingOf(await capture({ ...replies, ...failing }, true))).toEqual([
    repositoryHash(second),
  ])
  expect(pendingOf(await capture(replies, true))).toBeUndefined()
})

it('records nothing about pending work after capturing everything', async () => {
  const store = newStore(issues)
  const { client } = clientFor(replies)
  const options = { events: issues, repositories: [], recordPending: true, now }

  const { snapshot } = await captureContext(store, store.read(), client, options)

  expect(snapshot.manifest.context).toBeUndefined()
})
