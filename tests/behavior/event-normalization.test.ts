import { expect, it } from 'vitest'

import { KnownEvents } from '../../scripts/timeline/known-events'
import { normalizeEvent } from '../../scripts/timeline/normalize'
import { reconcile } from '../../src/timeline/reconcile'
import { githubClient } from '../fixtures/github-routes'
import { renan, repo } from '../fixtures/public-activity'
import { commitHit } from '../fixtures/sync-harness'

it('preserves independent pushes and verified authored commits without guessing content from a head SHA', async () => {
  const sha = 'a'.repeat(40)
  const { client } = githubClient({
    '/repos/example/project': repo,
    ['/repos/example/project/commits/' + sha]: {
      sha,
      author: renan,
      html_url: 'https://github.com/example/project/commit/' + sha,
      commit: {
        author: { date: '2026-11-29T12:00:00Z', email: 'excluded@example.test' },
        message: 'Actual subject\n\nPrivate body',
      },
    },
  })
  const push = {
    id: '100',
    type: 'PushEvent',
    actor: renan,
    repo: { id: 42, name: 'example/project' },
    created_at: '2026-11-30T13:00:00Z',
    payload: { ref: 'refs/heads/main', head: sha },
  }
  const first = await normalizeEvent(client, push, 'rest-events')
  expect(first.events.map((event) => event.type)).toEqual(['push'])
  expect(first.events[0].subject).toBe('refs/heads/main')
  const second = await normalizeEvent(
    client,
    { ...push, id: '101', payload: { ...push.payload, commits: [{ sha }] } },
    'gharchive',
  )
  const third = await normalizeEvent(
    client,
    { ...push, id: '102', payload: { ...push.payload, commits: [{ sha }] } },
    'gharchive',
  )
  const rows = reconcile(first.events, [...second.events, ...third.events]).events
  expect(rows.filter((event) => event.type === 'push')).toHaveLength(3)
  expect(
    rows.filter((event) => event.type === 'commit').map((event) => event.subject),
  ).toEqual(['Actual subject'])
  expect(JSON.stringify(rows)).not.toContain('excluded@example.test')
  expect(JSON.stringify(rows)).not.toContain('Private body')
})

it('retains a known push and known child commit while verifying an archived new child with an empty message', async () => {
  const sha = 'a'.repeat(40)
  const nextSha = 'b'.repeat(40)
  const source = {
    id: '100',
    type: 'PushEvent',
    actor: renan,
    repo: { id: 42, name: 'example/project' },
    created_at: '2026-11-30T13:00:00Z',
    payload: { ref: 'refs/heads/main', head: sha, commits: [{ sha }] },
  }
  const commitPath = '/repos/example/project/commits/'
  const routes = {
    '/repos/example/project': repo,
    [commitPath + sha]: commitHit(sha, '2026-11-29T12:00:00Z', {
      commit: { author: { date: '2026-11-29T12:00:00Z' }, message: 'Known subject' },
    }),
    [commitPath + nextSha]: commitHit(nextSha, '2026-11-29T12:00:00Z', {
      commit: { author: { date: '2026-11-29T12:00:00Z' }, message: '' },
    }),
  }
  const original = await normalizeEvent(
    githubClient(routes).client,
    source,
    'rest-events',
  )
  const { client, calls } = githubClient(routes)
  const result = await normalizeEvent(
    client,
    {
      ...source,
      payload: { ...source.payload, commits: [{ sha }, { sha: nextSha }] },
    },
    'gharchive',
    { known: new KnownEvents(original.events) },
  )
  expect(calls.map(({ path }) => path)).toEqual([
    '/repos/example/project/commits/' + nextSha,
  ])
  expect(result.events.map((event) => [event.type, event.subject])).toEqual([
    ['push', 'refs/heads/main'],
    ['commit', 'Known subject'],
    ['commit', 'Commit ' + nextSha],
  ])
  expect(result.events[0].sourceRefs).toEqual([
    { source: 'gharchive', id: '100' },
    { source: 'rest-events', id: '100' },
  ])
})
