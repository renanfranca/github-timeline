import { expect, it } from 'vitest'

import { scriptedGitHub, startedAt, status } from '../fixtures/scripted-github'

const ok = status(200, {}, '{"ok":true}')
const oneMinute = 60_000
const at = (seconds: number) => String(startedAt / 1000 + seconds)
const notice = (message: unknown) => JSON.stringify({ message })
const secondaryLimit = 'You have exceeded a secondary rate limit.'
const failureOf = (request: Promise<unknown>) => request.catch((error: unknown) => error)

it.each([500, 503])('retries HTTP %i twice with growing pauses', async (code) => {
  const recovering = scriptedGitHub([status(code), status(code), ok])
  const broken = scriptedGitHub([status(code)])

  const recovered = await recovering.client.request('/repos/example/project')

  expect(recovered.body).toEqual({ ok: true })
  expect(recovering.pauses).toEqual([250, 500])
  await expect(broken.client.request('/repos/example/project')).rejects.toThrow(
    `HTTP ${code}`,
  )
  expect(broken.pauses).toEqual([250, 500])
  expect(broken.calls).toHaveLength(3)
})

it('pauses in real time when no other pause is given', async () => {
  const { client } = scriptedGitHub([status(500), ok], { sleep: undefined })
  const before = performance.now()

  await client.request('/repos/example/project')

  expect(performance.now() - before).toBeGreaterThan(200)
})

it('waits for a limit of up to five seconds and fails on the third one', async () => {
  const limited = status(429, { 'retry-after': '5' })
  const recovering = scriptedGitHub([limited, ok])
  const broken = scriptedGitHub([limited])

  const recovered = await recovering.client.request('/repos/example/project')
  const failure = await failureOf(broken.client.request('/repos/example/project'))

  expect(recovered.body).toEqual({ ok: true })
  expect(recovering.pauses).toEqual([5000])
  expect(failure).toMatchObject({ status: 429, retryAt: startedAt + 15_000 })
  expect(broken.pauses).toEqual([5000, 5000])
})

it('waits at least one second when GitHub asks for none', async () => {
  const { client, pauses } = scriptedGitHub([status(429, { 'retry-after': '0' }), ok])

  await client.request('/repos/example/project')

  expect(pauses).toEqual([1000])
})

it.each([
  ['a wait in seconds', { 'retry-after': '6' }, 6000],
  ['a date', { 'retry-after': 'Sun, 20 Dec 2026 12:02:00 GMT' }, 2 * oneMinute],
  ['an ISO date', { 'retry-after': '2026-12-20T12:02:00+00:00' }, 2 * oneMinute],
  ['an unreadable wait', { 'retry-after': 'soon' }, oneMinute],
  ['no wait', {}, oneMinute],
  [
    'an exhausted quota and its reset',
    { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': at(300) },
    5 * oneMinute,
  ],
  [
    'an exhausted quota that resets now',
    { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': at(0) },
    oneMinute,
  ],
  [
    'an exhausted quota that was already reset',
    { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': at(-30) },
    oneMinute,
  ],
  [
    'quota left before a later reset',
    { 'x-ratelimit-remaining': '9', 'x-ratelimit-reset': at(300) },
    oneMinute,
  ],
])('reports when to retry after a limit with %s', async (_, headers, delay) => {
  const { client, calls } = scriptedGitHub([status(429, headers)])

  const failure = await failureOf(client.request('/repos/example/project'))

  expect(failure).toMatchObject({ status: 429, retryAt: startedAt + delay })
  expect(client.retryAt).toBe(startedAt + delay)
  expect(calls).toHaveLength(1)
})

it.each([
  ['a requested wait', { 'retry-after': '120' }, null],
  ['a secondary limit notice', {}, notice(secondaryLimit)],
  ['a notice just within the bound', {}, notice(secondaryLimit).padEnd(8191)],
])('treats a refusal with %s as a limit', async (_, headers, body) => {
  const { client } = scriptedGitHub([status(403, headers, body)])

  await expect(client.request('/search/issues')).rejects.toThrow('HTTP 403')

  expect(client.retryAt).toBeGreaterThan(startedAt)
})

it.each([
  ['an empty body', null],
  ['a body that is not JSON', secondaryLimit],
  ['a body that is not an object', 'null'],
  ['a message that is not text', notice([secondaryLimit])],
  ['another message', notice('Resource not accessible')],
  ['an oversized notice', notice(secondaryLimit).padEnd(8192)],
])('treats a refusal with %s as denied access', async (_, body) => {
  const { client } = scriptedGitHub([status(403, {}, body)])

  await expect(client.request('/search/issues')).rejects.toThrow('HTTP 403')

  expect(client.retryAt).toBe(0)
})

it('does not mistake a missing resource for a limit', async () => {
  const { client } = scriptedGitHub([
    status(404, { 'x-ratelimit-remaining': '0', 'retry-after': '120' }),
  ])

  await expect(client.request('/repos/example/project')).rejects.toThrow('HTTP 404')

  expect(client.retryAt).toBe(0)
})

it.each([
  ['0', startedAt + 300_000],
  ['9', 0],
])('defers later requests when %s remain after a success', async (remaining, retryAt) => {
  const headers = { 'x-ratelimit-remaining': remaining, 'x-ratelimit-reset': at(300) }
  const { client } = scriptedGitHub([status(200, headers, '{}')])

  await client.request('/repos/example/project')

  expect(client.retryAt).toBe(retryAt)
})

it.each([
  ['/users/renanfranca/events/public', '60', startedAt + oneMinute],
  ['/users/renanfranca/events/public', '0', 0],
  ['/users/renanfranca/events/public', 'soon', 0],
  ['/users/renanfranca/events/public', 'Infinity', 0],
  ['/repos/events/public/project', '60', 0],
])(
  'after %s with poll interval %s allows polling at %i',
  async (path, interval, allowedAt) => {
    const { client } = scriptedGitHub([
      status(200, { 'x-poll-interval': interval }, '[]'),
    ])

    await client.request(path)

    expect(client.pollUntil).toBe(allowedAt)
  },
)
