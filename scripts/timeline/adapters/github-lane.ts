import { GitHubError, rateLimitDeadline } from './github-response'
import type { JsonObject } from './json-values'

export type Observation = { record: JsonObject; capturedAt: string }

// GitHub counts requests with and without the token apart, so each lane has its own limit.
export class RequestLane {
  readonly headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  }
  readonly details = new Map<string, Promise<Observation>>()

  constructor(
    private deadline = 0,
    token?: string,
  ) {
    if (token) this.headers.Authorization = 'Bearer ' + token
  }

  get limitedUntil(): number {
    return this.deadline
  }

  refuseWhileLimited(now: number): void {
    if (this.deadline > now) throw new GitHubError(429, this.deadline)
  }

  noteQuota(headers: Headers): void {
    if (headers.get('x-ratelimit-remaining') !== '0') return
    const reset = Number(headers.get('x-ratelimit-reset')) * 1000
    this.deadline = Math.max(this.deadline, reset)
  }

  defer(headers: Headers, now: number): void {
    this.deadline = Math.max(now + 1000, rateLimitDeadline(headers, now))
  }
}
