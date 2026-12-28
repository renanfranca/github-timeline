import { expect, it } from 'vitest'

import { number } from '../../scripts/timeline/adapters/github-rest'
import { scriptedGitHub, status } from '../fixtures/scripted-github'

const largestBody = 64 * 1024 * 1024
const bytes = (value: string) => new TextEncoder().encode(value)

function streamed(chunks: Uint8Array[]): {
  body: ReadableStream
  released: () => boolean
} {
  let cancelled = false
  const pending = [...chunks]
  const body = new ReadableStream({
    pull(controller) {
      const chunk = pending.shift()
      if (chunk) controller.enqueue(chunk)
      else controller.close()
    },
    cancel() {
      cancelled = true
    },
  })
  return { body, released: () => cancelled }
}

function respond(chunks: Uint8Array[], code = 200) {
  const { body, released } = streamed(chunks)
  const { client } = scriptedGitHub([status(code, {}, body)])
  return { released, request: () => client.request('/repos/example/project') }
}

it('reads a character split between two chunks', async () => {
  const encoded = bytes('"ação"')
  const { request } = respond([encoded.slice(0, 3), encoded.slice(3)])

  const { body } = await request()

  expect(body).toBe('ação')
})

it.each([
  ['an invalid byte', [bytes('"'), Uint8Array.of(0xff), bytes('"')]],
  ['a character cut at the end', [bytes('1'), Uint8Array.of(0xc3)]],
])('refuses a body with %s', async (_, chunks) => {
  await expect(respond(chunks).request()).rejects.toThrow('not valid for encoding utf-8')
})

it('refuses a successful response without a body', async () => {
  const { client } = scriptedGitHub([status(200)])

  await expect(client.request('/repos/example/project')).rejects.toThrow(
    'Missing GitHub response body',
  )
})

it('accepts a body of 64 MiB and releases a larger one', async () => {
  const padding = new Uint8Array(largestBody - 1).fill(0x20)
  const largest = respond([bytes('1'), padding])
  const oversized = respond([bytes('1'), padding, bytes(' '), bytes(' ')])

  const { body } = await largest.request()

  expect(body).toBe(1)
  await expect(oversized.request()).rejects.toThrow(
    'GitHub response exceeds bounded size',
  )
  expect(oversized.released()).toBe(true)
})

it('releases a refusal too large to be a limit notice', async () => {
  const { request, released } = respond([bytes(' '.repeat(8192)), bytes(' ')], 403)

  await expect(request()).rejects.toThrow('HTTP 403')

  expect(released()).toBe(true)
})

it('reports a refusal whose body breaks midway as denied access', async () => {
  const broken = new ReadableStream({
    pull: (controller) => controller.error(new Error('connection reset')),
  })
  const { client } = scriptedGitHub([status(403, {}, broken)])

  await expect(client.request('/repos/example/project')).rejects.toThrow('HTTP 403')
})

it('refuses a detail that is not an object', async () => {
  const { client } = scriptedGitHub([status(200, {}, '[]')])

  await expect(client.detail('/repos/example/project')).rejects.toThrow(
    'Expected a JSON object',
  )
})

it('asks once for each detail and keeps anonymous answers apart', async () => {
  const { client, calls } = scriptedGitHub([status(200, {}, '{"id":42}')], {
    token: 'test-token',
  })
  const path = '/repos/example/project'

  await client.detail(path)
  await client.observeDetail(path)
  await client.detail(path, true)
  await client.observeDetail(path, true)

  const authenticated = calls.map(({ init }) =>
    new Headers(init?.headers).has('authorization'),
  )
  expect(authenticated).toEqual([true, false])
})

it('observes a detail with the token unless asked otherwise', async () => {
  const { client, calls } = scriptedGitHub([status(200, {}, '{"id":42}')], {
    token: 'test-token',
  })

  await client.observeDetail('/repos/example/project')

  expect(new Headers(calls[0].init?.headers).has('authorization')).toBe(true)
})

it('reads a positive integer written as a number or as digits', () => {
  expect([number(42), number('42')]).toEqual([42, 42])
})

it.each([['1e3'], ['x42'], ['42x'], [[42]], [0], [1.5], [null]])(
  'refuses %j as a positive integer',
  (value) => {
    expect(() => number(value)).toThrow()
  },
)
