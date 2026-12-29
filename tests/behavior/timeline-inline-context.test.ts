// @vitest-environment jsdom
import { expect, it } from 'vitest'

import {
  inlineContextKey,
  onceWhileSuccessful,
} from '../../docs/components/timeline/inline-context'
import { mountInlineContext } from '../fakes/inline-context'
import { selectionOf } from '../fixtures/selections'

// A request that records how often it was made and answers with each outcome in turn.
function counted(...outcomes: Promise<string>[]) {
  let calls = 0
  return { calls: () => calls, request: () => outcomes[calls++] }
}

it('identifies the inline context injection key', () => {
  expect(inlineContextKey.description).toBe('inline-context')
})

it('shares a pending and a resolved request, but not between keys', async () => {
  const once = onceWhileSuccessful<string>()
  const { calls, request } = counted(Promise.resolve('ready'), Promise.resolve('again'))

  const shared = [once('shared', request), once('shared', request)]

  expect(await Promise.all(shared)).toEqual(['ready', 'ready'])
  expect(await once('shared', async () => 'stale')).toBe('ready')
  expect(await once('other', async () => 'distinct')).toBe('distinct')
  expect(calls()).toBe(1)
})

it('makes a request again after it failed', async () => {
  const once = onceWhileSuccessful<string>()
  const failure = Promise.reject(new Error('temporary'))
  const { calls, request } = counted(failure, Promise.resolve('recovered'))

  await expect(once('retry', request)).rejects.toThrow('temporary')
  expect(await once('retry', request)).toBe('recovered')
  expect(calls()).toBe(2)
})

it('builds repository links and navigates while preserving active filters', () => {
  window.history.replaceState({}, '', '/pt/')
  const { context, selection, navigations, unmount } = mountInlineContext()

  expect(context.repositoryHref('owner/repo')).toBe('/pt/?repo=owner%2Frepo')
  context.showRepository('owner/repo')
  expect(navigations).toEqual([])

  const active = selectionOf('q=fix&type=pr_opened')
  selection.value = active
  expect(context.repositoryHref('owner/repo')).toBe(
    '/pt/?type=pr_opened&repo=owner%2Frepo&q=fix',
  )
  context.showRepository('owner/repo')
  expect(navigations).toEqual([{ ...active, repo: 'owner/repo' }])
  unmount()
})
