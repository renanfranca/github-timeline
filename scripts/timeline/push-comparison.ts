import { subjectId, type TimelineEvent } from '../../src/timeline/events'

import { array, nextPage, object, text, type JsonObject } from './adapters/github-rest'
import { commitFromRecord, isSha } from './commit-record'
import {
  identity,
  type NormalizeContext,
  type NormalizedEvent,
} from './normalize-primitives'
import { confirmedUnavailable } from './visibility'

type Comparison = {
  repository: TimelineEvent['repository']
  events: TimelineEvent[]
  gaps: Set<string>
  seen: Set<string>
  expected: number
}

const mostPages = 3
const mostCommits = 300

function usableSha(value: unknown): value is string {
  return isSha(value) && !/^0+$/.test(value)
}

function commitCount(value: unknown): number {
  const count = Number(value)
  if (!Number.isSafeInteger(value) || count < 0) throw new RangeError()
  return count
}

function addCommit(
  detail: JsonObject,
  comparison: Comparison,
  context: NormalizeContext,
): void {
  const { repository, events, gaps, seen } = comparison
  const sha = text(detail.sha).toLowerCase()
  if (!usableSha(sha) || seen.has(sha)) {
    gaps.add('push-compare-invalid-commit')
    return
  }
  seen.add(sha)
  if (!detail.author) {
    gaps.add('push-compare-unattributed')
    return
  }
  if (identity(detail.author).id !== subjectId) return
  const event = commitFromRecord(detail, repository, 'rest-events', context.known)
  if (event) events.push(event)
}

function readCommit(
  value: unknown,
  comparison: Comparison,
  context: NormalizeContext,
): void {
  try {
    addCommit(object(value), comparison, context)
  } catch {
    comparison.gaps.add('push-compare-invalid-commit')
  }
}

async function readPage(
  context: NormalizeContext,
  url: string,
  comparison: Comparison,
): Promise<string | undefined> {
  const response = await context.client.request(url, true)
  const result = object(response.body)
  context.evidence.comparison(url, result, response.capturedAt)
  const total = commitCount(result.total_commits)
  comparison.expected = Math.max(comparison.expected, total)
  if (result.status !== 'ahead') comparison.gaps.add('push-compare-diverged')
  for (const value of array(result.commits)) readCommit(value, comparison, context)
  return nextPage(response.headers, url)
}

function shortfall(
  { seen, expected }: Comparison,
  head: string,
  next: string | undefined,
): string[] {
  if (expected > mostCommits && seen.size >= mostCommits) {
    return ['push-compare-capacity-limit']
  }
  const headMissing = expected > 0 && !seen.has(head.toLowerCase())
  const complete = !next && seen.size === expected && !headMissing
  return complete ? [] : ['unverified-commit-comparison']
}

async function readPages(
  context: NormalizeContext,
  first: string,
  comparison: Comparison,
): Promise<string | undefined> {
  let next: string | undefined = first
  for (let page = 0; next && page < mostPages; page++) {
    next = await readPage(context, next, comparison)
  }
  return next
}

export async function comparePushCommits(
  context: NormalizeContext,
  repository: TimelineEvent['repository'],
  { before, head }: JsonObject,
): Promise<NormalizedEvent> {
  if (!usableSha(before) || !usableSha(head) || before === head) {
    return { events: [], gaps: ['push-compare-unavailable'] }
  }
  const events: TimelineEvent[] = []
  const gaps = new Set<string>()
  const comparison = { repository, events, gaps, seen: new Set<string>(), expected: 0 }
  const path = `/repos/${repository.name}/compare/${before}...${head}?per_page=100`
  try {
    const next = await readPages(context, path, comparison)
    shortfall(comparison, head, next).forEach((gap) => gaps.add(gap))
  } catch (error) {
    gaps.add(
      confirmedUnavailable(error)
        ? 'push-compare-unavailable'
        : 'unverified-commit-comparison',
    )
  }
  return { events, gaps: [...gaps] }
}
