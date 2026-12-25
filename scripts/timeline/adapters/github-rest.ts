import { z } from 'zod'
import { parseSourceJson, isSourceObject } from './source-store'
import { boundedBody, rateLimitDeadline, secondaryLimit } from './github-response'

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
type Lane = { limit: () => number; defer: (until: number) => void }
type Attempt = { response: GitHubResponse } | { next: URL }

function redirectTarget(url: URL, response: Response): URL {
  const location = response.headers.get('location')
  if (!location) throw new GitHubError(response.status)
  const redirected = new URL(location, url)
  if (!samePublicScope(url, redirected)) throw new Error('Invalid public-source redirect')
  return redirected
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
    const headers = this.headers(anonymous)
    const lane = this.lane(anonymous)
    for (let attempt = 0; attempt < 3; attempt++) {
      const outcome = await this.attempt(url, headers, lane, attempt)
      if ('response' in outcome) return outcome.response
      url = outcome.next
    }
    throw new GitHubError(0)
  }

  private headers(anonymous: boolean): Record<string, string> {
    const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }
    if (this.token && !anonymous) headers.Authorization = 'Bearer ' + this.token
    return headers
  }

  private lane(anonymous: boolean): Lane {
    return {
      limit: () => anonymous ? this.anonymousLimitedUntil : this.limitedUntil,
      defer: until => {
        if (anonymous) this.anonymousLimitedUntil = until
        else this.limitedUntil = until
      },
    }
  }

  private async attempt(url: URL, headers: Record<string, string>, lane: Lane, attempt: number): Promise<Attempt> {
    if (url.origin !== apiOrigin || url.username || url.password) throw new Error('Invalid GitHub API URL')
    if (lane.limit() > this.now()) throw new GitHubError(429, lane.limit())
    const response = await this.send(url, headers, attempt)
    if (!response) return { next: url }
    this.notePollInterval(url, response)
    if ([301, 302, 307, 308].includes(response.status)) return { next: redirectTarget(url, response) }
    if (response.ok) return { response: await this.accept(response, lane) }
    await this.recoverFromFailure(response, lane, attempt)
    return { next: url }
  }

  private async send(url: URL, headers: Record<string, string>, attempt: number): Promise<Response | undefined> {
    try {
      return await this.transport(url.href, { headers, redirect: 'manual', signal: AbortSignal.timeout(30000) })
    } catch {
      if (attempt === 2) throw new GitHubError(0)
      await this.sleep(250 * (attempt + 1))
      return undefined
    }
  }

  private notePollInterval(url: URL, response: Response): void {
    if (!/\/events\/public$/.test(url.pathname)) return
    const interval = Number(response.headers.get('x-poll-interval'))
    if (Number.isFinite(interval) && interval > 0) this.pollingUntil = Math.max(this.pollingUntil, this.now() + interval * 1000)
  }

  private async accept(response: Response, lane: Lane): Promise<GitHubResponse> {
    if (response.headers.get('x-ratelimit-remaining') === '0') {
      lane.defer(Math.max(lane.limit(), Number(response.headers.get('x-ratelimit-reset')) * 1000))
    }
    return { status: response.status, body: parseSourceJson(await boundedBody(response)), headers: response.headers, capturedAt: new Date().toISOString() }
  }

  private async recoverFromFailure(response: Response, lane: Lane, attempt: number): Promise<void> {
    const remaining = response.headers.get('x-ratelimit-remaining')
    const retry = response.headers.get('retry-after')
    const limited = response.status === 429 || (response.status === 403 && (remaining === '0' || retry !== null || await secondaryLimit(response)))
    if (limited) return this.waitForLimit(response, lane, attempt)
    if (response.status >= 500 && attempt < 2) return this.sleep(250 * (attempt + 1))
    throw new GitHubError(response.status)
  }

  private async waitForLimit(response: Response, lane: Lane, attempt: number): Promise<void> {
    const until = rateLimitDeadline(response.headers, this.now)
    lane.defer(Math.max(this.now() + 1000, until))
    if (attempt < 2 && lane.limit() - this.now() <= 5000) return this.sleep(lane.limit() - this.now())
    throw new GitHubError(response.status, lane.limit())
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
