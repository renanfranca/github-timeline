import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { synchronize } from '../../scripts/timeline/synchronize'
import { reply, type Routes } from '../fixtures/github-routes'
import { publicationCheckout } from '../fixtures/publication-checkout'
import { syncRouteClient, watchEvent } from '../fixtures/sync-harness'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-workflow-')
const timeout = 20_000
const lastDay = { from: '2026-12-19', to: '2026-12-19' }
const feed = { '*/events/public': [watchEvent('900', '2026-12-19T11:00:00Z')] }

type Checkout = ReturnType<typeof publicationCheckout>

const acquire = ({ store }: Checkout, time: string, routes: Routes = {}) => {
  const { client } = syncRouteClient({ ...routes, ...feed })
  return synchronize(store, client, 'recent', { now: Date.parse(time) })
}

// The feed answered and the searches did not, so the acquisition is incomplete.
async function partiallyAcquired() {
  const checkout = publicationCheckout(temporaryRoot())
  const acquisition = await acquire(checkout, '2026-12-20T12:00:00Z', {
    '/search/*': reply(503),
  })
  const { sources, events } = acquisition.snapshot
  const rawPath = 'timeline-data/source-objects/' + sources[0].digest + '.json'
  return { ...checkout, acquisition, raw: sources[0], rawPath, event: events[0] }
}

async function partiallyPublished() {
  const checkout = await partiallyAcquired()
  checkout.persist(2)
  return { ...checkout, committed: checkout.head() }
}

it(
  'publishes what an incomplete acquisition brought',
  async () => {
    const { acquisition, head, published, persist, git, raw, rawPath, output, summary } =
      await partiallyAcquired()
    const original = head()

    persist(2)

    expect(acquisition.failed).toBe(true)
    expect(acquisition.snapshot.events).toHaveLength(1)
    expect(head()).not.toBe(original)
    expect(published()).toBe(head())
    expect(JSON.parse(git('show', 'HEAD:' + rawPath))).toEqual(raw.record)
    const files = git('ls-tree', '-r', '--name-only', 'HEAD')
    expect(files).toContain('timeline-data/source-indexes/')
    const manifest = JSON.parse(git('show', 'HEAD:timeline-data/manifest.json'))
    expect(manifest.collector.settled['rest-events']).toEqual([lastDay])
    expect(output()).toContain('eligible=true')
    expect(output()).toContain('acquisition=2')
    expect(summary()).toContain('Acquisition incomplete')
  },
  timeout,
)

it(
  'refuses to publish altered or unknown evidence',
  async () => {
    const { repository, store, git, persist, published, rawPath, committed } =
      await partiallyPublished()

    writeFileSync(join(repository, rawPath), '{}')
    expect(() => persist(2)).toThrow()
    git('restore', rawPath)
    const unknown = join(store.root, 'source-objects', 'unknown.json')
    writeFileSync(unknown, '{}')
    expect(() => persist(2)).toThrow()
    rmSync(unknown)

    expect(published()).toBe(committed)
  },
  timeout,
)

it(
  'publishes the recovery of a failed search and makes no commit without a change',
  async () => {
    const checkout = await partiallyPublished()
    const { head, persist, summary, committed } = checkout

    const recovered = await acquire(checkout, '2026-12-20T18:00:00Z')
    persist(0)
    const recovery = head()
    persist(0)

    expect(recovered.failed).toBe(false)
    expect(recovered.snapshot.events).toHaveLength(1)
    const { settled } = recovered.snapshot.manifest.collector
    expect(settled['rest-search']).toEqual([lastDay])
    expect(recovery).not.toBe(committed)
    expect(head()).toBe(recovery)
    expect(summary()).toContain('no material snapshot change')
  },
  timeout,
)

it(
  'keeps the published evidence of a removed action',
  async () => {
    const { store, git, persist, event, raw, rawPath } = await partiallyPublished()

    store.remove(event.id)
    persist(2)

    expect(JSON.parse(git('show', 'HEAD:' + rawPath))).toEqual(raw.record)
    expect(store.validate().events).toEqual([])
  },
  timeout,
)

it(
  'stores what changed under an invalid configuration without publishing the site',
  async () => {
    const { store, head, published, persist, output, committed } =
      await partiallyPublished()
    store.update({ settled: { 'rest-search': [lastDay] } })

    persist(3)

    expect(output()).toContain('eligible=false')
    expect(output()).toContain('acquisition=3')
    expect(head()).not.toBe(committed)
    expect(published()).toBe(head())
  },
  timeout,
)

it(
  'refuses to publish a broken store',
  async () => {
    const { store, persist, published, committed } = await partiallyPublished()
    writeFileSync(join(store.root, 'manifest.json'), '{}')

    expect(() => persist(2)).toThrow()

    expect(published()).toBe(committed)
  },
  timeout,
)

it(
  'does not publish the site when the remote refuses the commit',
  async () => {
    const { remote, store, persist, published, output, committed } =
      await partiallyPublished()
    store.update({ settled: { 'rest-search': [lastDay] } })
    const hook = join(remote, 'hooks/pre-receive')
    writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 })

    expect(() => persist(2)).toThrow()

    expect(output()).not.toContain('eligible=')
    expect(published()).toBe(committed)
  },
  timeout,
)
