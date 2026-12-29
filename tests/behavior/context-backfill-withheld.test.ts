import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { backfillContext } from '../../scripts/timeline/context'
import { logicalHash } from '../../scripts/timeline/known-events'
import { action, project } from '../fixtures/context-activity'
import { fakeClient, publicRepo, type Call } from '../fixtures/context-github-fakes'
import { contextStores, maintainer, read, renan } from '../fixtures/context-store'

const temporaryStore = contextStores()
const now = Date.parse('2026-12-21T12:00:00Z')

const deleted = action('pr_opened', { number: 9 })
const hidden = action('pr_opened', { number: 1 }, { id: 44, name: 'example/hidden' })
const foreign = action('issue_comment', { number: 3, id: 77 })
const leaked = action('pr_opened', { number: 10 })
const responses = {
  '/repos/example/project': publicRepo(42, 'example/project'),
  '/repos/example/hidden': publicRepo(44, 'example/hidden', {
    private: true,
    visibility: 'private',
  }),
  '/repos/example/project/issues/comments/77': {
    id: 77,
    user: maintainer,
    body: 'Someone else wrote this',
  },
  '/repos/example/project/pulls/10': {
    number: 10,
    user: renan,
    body: 'Private text',
    base: { repo: { private: true } },
    repository: { private: true },
  },
}

// Backfills a deleted, a hidden, a foreign and a leaked text, none of which may be published.
async function withheldBackfill() {
  const { store, target } = temporaryStore(() => new Date(now).toISOString())
  store.update({ events: [deleted, hidden, foreign, leaked] })
  const backfill = async () => {
    const calls: Call[] = []
    const client = fakeClient(responses, calls)
    return { calls, ...(await backfillContext(store, client, undefined, now)) }
  }
  return { store, target, backfill, first: await backfill() }
}

it('reports a deleted PR, a private repository and another author', async () => {
  const { store, first } = await withheldBackfill()

  expect(first.summary).toMatchObject({
    captured: 0,
    unavailable: 3,
    notAuthored: 1,
    pending: 0,
    repositories: { refreshed: 1, unavailable: 1, pending: 0 },
  })
  const { context } = store.read().manifest
  expect(Object.keys(context!.unavailable).sort()).toEqual(
    [deleted, hidden, leaked].map((event) => logicalHash(event.id)).sort(),
  )
})

it('checks each repository without credentials before asking for its resources', async () => {
  const { first } = await withheldBackfill()

  const asked = first.calls.map(({ path, authenticated }) => ({ path, authenticated }))
  const resource = (path: string) => ({
    path: '/repos/' + project.name + path,
    authenticated: true,
  })
  expect(asked).toEqual([
    { path: '/repos/example/project', authenticated: false },
    ...['/issues/comments/77', '/pulls/10', '/pulls/9'].map(resource),
    { path: '/repos/example/hidden', authenticated: false },
  ])
})

it('neither stores a private text nor publishes a withheld one', async () => {
  const { store, target } = await withheldBackfill()

  const { sources, manifest } = store.read()
  expect(JSON.stringify(sources)).not.toContain('Private text')
  expect(Object.keys(manifest).filter((name) => name.startsWith('legacy'))).toEqual([])
  const comment = sources.find(({ identity }) => identity.endsWith('/issues/comments/77'))
  expect(comment?.kind).toBe('detail')
  store.prepare(target)
  expect(existsSync(join(target, 'details'))).toBe(false)
  expect(read(target, 'repositories.json').repositories).toContainEqual({
    id: 44,
    names: ['example/hidden'],
    unavailable: true,
  })
})

it('does not ask again for what was withheld', async () => {
  const { backfill } = await withheldBackfill()

  const { calls, exitCode } = await backfill()

  expect(calls).toEqual([])
  expect(exitCode).toBe(0)
})
