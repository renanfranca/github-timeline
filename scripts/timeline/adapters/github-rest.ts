import { setTimeout as pause } from 'node:timers/promises'

import { type Observation, RequestLane } from './github-lane'
import { boundedBody, GitHubError, rateLimited } from './github-response'
import { apiOrigin, isApiUrl, isPublicFeed, redirectTarget } from './github-scope'
import { object, type JsonObject } from './json-values'
import { parseSourceJson } from './source-store'

export { GitHubError } from './github-response'
export { nextPage } from './github-scope'
export { array, number, object, text, type JsonObject } from './json-values'

type Options = {
  token?: string
  transport?: typeof fetch
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  retryAt?: number
  publicRetryAt?: number
}
export type GitHubResponse = {
  body: unknown
  headers: Headers
  status: number
  capturedAt: string
}
type Attempt = { response: GitHubResponse } | { next: URL }

const maxAttempts = 3
const lastAttempt = maxAttempts - 1
const longestWait = 5000

export class GitHubRest {
  private readonly transport: typeof fetch
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly authenticated: RequestLane
  private readonly anonymous: RequestLane
  private pollingUntil = 0

  constructor(options: Options = {}) {
    this.transport = options.transport ?? fetch
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? pause
    this.authenticated = new RequestLane(options.retryAt, options.token)
    this.anonymous = new RequestLane(options.publicRetryAt)
  }

  get retryAt(): number {
    return this.authenticated.limitedUntil
  }

  get publicRetryAt(): number {
    return this.anonymous.limitedUntil
  }

  get pollUntil(): number {
    return this.pollingUntil
  }

  request(path: string, anonymous = false): Promise<GitHubResponse> {
    return this.requestIn(this.lane(anonymous), path)
  }

  async detail(path: string, anonymous = false): Promise<JsonObject> {
    return (await this.observeDetail(path, anonymous)).record
  }

  observeDetail(path: string, anonymous = false): Promise<Observation> {
    const lane = this.lane(anonymous)
    const known = lane.details.get(path)
    if (known) return known
    const pending = this.requestIn(lane, path).then(({ body, capturedAt }) => ({
      record: object(body),
      capturedAt,
    }))
    lane.details.set(path, pending)
    return pending
  }

  private lane(anonymous: boolean): RequestLane {
    return anonymous ? this.anonymous : this.authenticated
  }

  private async requestIn(lane: RequestLane, path: string): Promise<GitHubResponse> {
    let url = new URL(path, apiOrigin)
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const outcome = await this.attempt(url, lane, attempt)
      if ('response' in outcome) return outcome.response
      url = outcome.next
    }
    throw new GitHubError(0)
  }

  private async attempt(url: URL, lane: RequestLane, attempt: number): Promise<Attempt> {
    if (!isApiUrl(url)) throw new Error('Invalid GitHub API URL')
    lane.refuseWhileLimited(this.now())
    const response = await this.send(url, lane, attempt)
    if (!response) return { next: url }
    this.notePollInterval(url, response)
    if ([301, 302, 307, 308].includes(response.status)) {
      return { next: redirectTarget(url, response) }
    }
    if (response.ok) return { response: await this.accept(response, lane) }
    await this.recoverFromFailure(response, lane, attempt)
    return { next: url }
  }

  private async send(
    url: URL,
    { headers }: RequestLane,
    attempt: number,
  ): Promise<Response | undefined> {
    try {
      const signal = AbortSignal.timeout(30_000)
      return await this.transport(url.href, { headers, redirect: 'manual', signal })
    } catch {
      if (attempt === lastAttempt) throw new GitHubError(0)
      await this.backOff(attempt)
      return undefined
    }
  }

  private notePollInterval(url: URL, response: Response): void {
    if (!isPublicFeed(url)) return
    const interval = Number(response.headers.get('x-poll-interval'))
    if (!Number.isFinite(interval) || interval <= 0) return
    this.pollingUntil = Math.max(this.pollingUntil, this.now() + interval * 1000)
  }

  private async accept(response: Response, lane: RequestLane): Promise<GitHubResponse> {
    const { headers, status } = response
    lane.noteQuota(headers)
    const body = parseSourceJson(await boundedBody(response))
    return { status, body, headers, capturedAt: new Date().toISOString() }
  }

  private async recoverFromFailure(
    response: Response,
    lane: RequestLane,
    attempt: number,
  ): Promise<void> {
    if (await rateLimited(response)) return this.waitForLimit(response, lane, attempt)
    if (response.status < 500 || attempt === lastAttempt) {
      throw new GitHubError(response.status)
    }
    return this.backOff(attempt)
  }

  private async waitForLimit(
    response: Response,
    lane: RequestLane,
    attempt: number,
  ): Promise<void> {
    const now = this.now()
    lane.defer(response.headers, now)
    const wait = lane.limitedUntil - now
    if (attempt === lastAttempt || wait > longestWait) {
      throw new GitHubError(response.status, lane.limitedUntil)
    }
    return this.sleep(wait)
  }

  private backOff(attempt: number): Promise<void> {
    return this.sleep(250 * (attempt + 1))
  }
}
