import { createHash } from 'node:crypto'

import { afterEach } from 'vitest'

import { requestUrl } from './request-url'

export type DataRequest = {
  url: string
  cache: RequestCache | undefined
  signal: AbortSignal | null | undefined
}

export const sha256 = (content: string): string =>
  createHash('sha256').update(content).digest('hex')

const textOf = (body: unknown): string =>
  typeof body === 'string' ? body : JSON.stringify(body)

// Replaces fetch by the public files that a test publishes, until the test ends.
export function dataServers() {
  const originalFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = originalFetch
  })
  return (published: Record<string, unknown> = {}) => {
    const files = new Map(Object.entries(published))
    const failures: number[] = []
    const requests: DataRequest[] = []
    const answer = (file: string): Response => {
      const status = failures.shift()
      if (status) return new Response('Unavailable', { status })
      if (!files.has(file)) return new Response('Missing', { status: 404 })
      return new Response(textOf(files.get(file)), {
        headers: { 'Content-Type': 'application/json' },
      })
    }
    globalThis.fetch = async (input, init) => {
      const url = requestUrl(input)
      requests.push({ url, cache: init?.cache, signal: init?.signal })
      return answer(url.replace('/data/', ''))
    }
    return {
      requests,
      urls: () => requests.map(({ url }) => url),
      // Publishes a file and returns the reference that a manifest makes to it.
      publish: (filename: string, body: unknown) => {
        files.set(filename, body)
        return { filename, digest: sha256(textOf(body)) }
      },
      failNext: (status = 500) => {
        failures.push(status)
      },
    }
  }
}
