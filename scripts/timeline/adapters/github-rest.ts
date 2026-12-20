import { z } from 'zod'

export type JsonObject = Record<string, unknown>
export function object(value: unknown): JsonObject {
  return z.record(z.string(), z.unknown()).parse(value)
}
export function array(value: unknown): unknown[] {
  return z.array(z.unknown()).parse(value)
}
export function text(value: unknown): string {
  return z.string().min(1).max(2048).parse(value)
}
export function number(value: unknown): number {
  return z.number().int().positive().safe().parse(typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value)
}

const apiOrigin = 'https://api.github.com'
export class GitHubError extends Error {
  constructor(readonly status: number, readonly retryAt?: number) {
    super(status === 0 ? 'GitHub transport failed' : `GitHub request failed (HTTP ${status})`)
  }
}
type Options = {
  token?: string
  transport?: typeof fetch
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  retryAt?: number
}
export type GitHubResponse = { body: unknown; headers: Headers; status: number }

async function secondaryLimit(response: Response): Promise<boolean> {
  const reader = response.body?.getReader()
  if (!reader) return false
  const decoder = new TextDecoder()
  let bytes = 0
  let message = ''
  try {
    while (bytes < 8192) {
      const { done, value } = await reader.read()
      if (done) {
        const data = JSON.parse(message + decoder.decode())
        return typeof data.message === 'string' && /secondary rate limit/i.test(data.message)
      }
      bytes += value.length
      if (bytes > 8192) return false
      message += decoder.decode(value, { stream: true })
    }
  } catch { return false }
  finally { await reader.cancel().catch(() => {}) }
  return false
}

export class GitHubRest {
  private readonly transport: typeof fetch
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly token?: string
  private readonly details = new Map<string, Promise<JsonObject>>()
  private limitedUntil = 0
  private pollingUntil = 0

  constructor(options: Options = {}) {
    this.transport = options.transport ?? fetch
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
    this.token = options.token
    this.limitedUntil = options.retryAt ?? 0
  }

  get retryAt(): number { return this.limitedUntil }

  get pollUntil(): number { return this.pollingUntil }

  async request(path: string): Promise<GitHubResponse> {
    let url = new URL(path, apiOrigin)
    const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }
    if (this.token) headers.Authorization = 'Bearer ' + this.token
    for (let attempt = 0; attempt < 3; attempt++) {
      if (url.origin !== apiOrigin || url.username || url.password) throw new Error('Invalid GitHub API URL')
      if (this.limitedUntil > this.now()) throw new GitHubError(429, this.limitedUntil)
      let response: Response
      try {
        response = await this.transport(url.href, { headers, redirect: 'manual', signal: AbortSignal.timeout(30000) })
      } catch {
        if (attempt === 2) throw new GitHubError(0)
        await this.sleep(250 * (attempt + 1))
        continue
      }
      if (/\/events\/public$/.test(url.pathname)) {
        const interval = Number(response.headers.get('x-poll-interval'))
        if (Number.isFinite(interval) && interval > 0) this.pollingUntil = Math.max(this.pollingUntil, this.now() + interval * 1000)
      }
      if (response.status === 301 || response.status === 302 || response.status === 307 || response.status === 308) {
        const location = response.headers.get('location')
        if (!location) throw new GitHubError(response.status)
        url = new URL(location, url)
        continue
      }
      if (response.ok) {
        if (response.headers.get('x-ratelimit-remaining') === '0') {
          this.limitedUntil = Math.max(this.limitedUntil, Number(response.headers.get('x-ratelimit-reset')) * 1000)
        }
        return { status: response.status, body: await response.json(), headers: response.headers }
      }
      const remaining = response.headers.get('x-ratelimit-remaining')
      const retry = response.headers.get('retry-after')
      const limited = response.status === 429 || (response.status === 403 && (remaining === '0' || retry !== null || await secondaryLimit(response)))
      if (limited) {
        const retryTime = retry && /^\d+$/.test(retry) ? this.now() + Number(retry) * 1000 : retry ? Date.parse(retry) : NaN
        const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000
        const until = Number.isFinite(retryTime) ? retryTime : remaining === '0' && reset > this.now() ? reset : this.now() + 60000
        this.limitedUntil = Math.max(this.now() + 1000, until)
        if (attempt < 2 && this.limitedUntil - this.now() <= 5000) {
          await this.sleep(this.limitedUntil - this.now())
          continue
        }
        throw new GitHubError(response.status, this.limitedUntil)
      }
      if (response.status >= 500 && attempt < 2) {
        await this.sleep(250 * (attempt + 1))
        continue
      }
      throw new GitHubError(response.status)
    }
    throw new GitHubError(0)
  }

  detail(path: string): Promise<JsonObject> {
    let pending = this.details.get(path)
    if (!pending) {
      pending = this.request(path).then(response => object(response.body))
      this.details.set(path, pending)
    }
    return pending
  }
}

export function nextPage(headers: Headers): string | undefined {
  const matches = headers.get('link')?.match(/<([^>]+)>;\s*rel="next"/)
  if (!matches) return undefined
  const url = new URL(matches[1])
  if (url.origin !== apiOrigin || url.username || url.password) throw new Error('Invalid pagination URL')
  return url.href
}
