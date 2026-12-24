import { z } from 'zod'
import { parseSourceJson, isSourceObject } from './source-store'

export type JsonObject = Record<string, unknown>
export function object(value: unknown): JsonObject {
  if (!isSourceObject(value)) throw new Error('Expected a JSON object')
  return value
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
  publicRetryAt?: number
}
export type GitHubResponse = { body: unknown; headers: Headers; status: number; capturedAt: string }
type Observation = { record: JsonObject; capturedAt: string }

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
  private readonly details = new Map<string, Promise<Observation>>()
  private limitedUntil = 0
  private anonymousLimitedUntil = 0
  private pollingUntil = 0

  constructor(options: Options = {}) {
    this.transport = options.transport ?? fetch
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
    this.token = options.token
    this.limitedUntil = options.retryAt ?? 0
    this.anonymousLimitedUntil = options.publicRetryAt ?? 0
  }

  get retryAt(): number { return this.limitedUntil }

  get publicRetryAt(): number { return this.anonymousLimitedUntil }

  get pollUntil(): number { return this.pollingUntil }

  async request(path: string, anonymous = false): Promise<GitHubResponse> {
    let url = new URL(path, apiOrigin)
    const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }
    if (this.token && !anonymous) headers.Authorization = 'Bearer ' + this.token
    const limit = () => anonymous ? this.anonymousLimitedUntil : this.limitedUntil
    const defer = (until: number) => {
      if (anonymous) this.anonymousLimitedUntil = until
      else this.limitedUntil = until
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      if (url.origin !== apiOrigin || url.username || url.password) throw new Error('Invalid GitHub API URL')
      if (limit() > this.now()) throw new GitHubError(429, limit())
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
        const redirected = new URL(location, url)
        if (!samePublicScope(url, redirected)) throw new Error('Invalid public-source redirect')
        url = redirected
        continue
      }
      if (response.ok) {
        if (response.headers.get('x-ratelimit-remaining') === '0') {
          defer(Math.max(limit(), Number(response.headers.get('x-ratelimit-reset')) * 1000))
        }
        return { status: response.status, body: parseSourceJson(await boundedBody(response)), headers: response.headers, capturedAt: new Date().toISOString() }
      }
      const remaining = response.headers.get('x-ratelimit-remaining')
      const retry = response.headers.get('retry-after')
      const limited = response.status === 429 || (response.status === 403 && (remaining === '0' || retry !== null || await secondaryLimit(response)))
      if (limited) {
        const retryTime = retry && /^\d+$/.test(retry) ? this.now() + Number(retry) * 1000 : retry ? Date.parse(retry) : NaN
        const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000
        const until = Number.isFinite(retryTime) ? retryTime : remaining === '0' && reset > this.now() ? reset : this.now() + 60000
        defer(Math.max(this.now() + 1000, until))
        if (attempt < 2 && limit() - this.now() <= 5000) {
          await this.sleep(limit() - this.now())
          continue
        }
        throw new GitHubError(response.status, limit())
      }
      if (response.status >= 500 && attempt < 2) {
        await this.sleep(250 * (attempt + 1))
        continue
      }
      throw new GitHubError(response.status)
    }
    throw new GitHubError(0)
  }

  async detail(path: string, anonymous = false): Promise<JsonObject> {
    return (await this.observeDetail(path, anonymous)).record
  }

  observeDetail(path: string, anonymous = false): Promise<Observation> {
    const key = (anonymous ? 'public:' : 'authenticated:') + path
    let pending = this.details.get(key)
    if (!pending) {
      pending = this.request(path, anonymous).then(response => ({ record: object(response.body), capturedAt: response.capturedAt }))
      this.details.set(key, pending)
    }
    return pending
  }
}

async function boundedBody(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Missing GitHub response body')
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let body = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return body + decoder.decode()
      bytes += value.length
      if (bytes > 64 * 1024 * 1024) throw new Error('GitHub response exceeds bounded size')
      body += decoder.decode(value, { stream: true })
    }
  } finally { await reader.cancel().catch(() => {}) }
}

function samePublicScope(previous: URL, next: URL): boolean {
  if (previous.pathname.startsWith('/search/')) return next.pathname === previous.pathname && next.searchParams.get('q') === previous.searchParams.get('q')
  if (previous.pathname.endsWith('/events/public')) {
    return ['/users/renanfranca/events/public', '/user/6011616/events/public'].includes(next.pathname)
  }
  return true
}

export function nextPage(headers: Headers, current: string): string | undefined {
  const matches = headers.get('link')?.match(/<([^>]+)>;\s*rel="next"/)
  if (!matches) return undefined
  const url = new URL(matches[1])
  if (url.origin !== apiOrigin || url.username || url.password || !samePublicScope(new URL(current, apiOrigin), url)) throw new Error('Invalid pagination URL')
  return url.href
}
