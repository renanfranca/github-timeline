import { z } from 'zod'

import type { Detail } from '../../src/timeline/dataset'
import { subjectId, type EventType, type TimelineEvent } from '../../src/timeline/events'

import type { JsonObject } from './adapters/json-values'
import { parsedSourceJson } from './adapters/source-json'
import { isSourceObject } from './adapters/source-store'
import { caseless, repositoryKey } from './repository-identity'

export type Found = {
  text: string | null
  authorId?: unknown
  place?: Pick<Detail, 'path' | 'line'>
}

// Only the types listed here have a text to publish.
const resourcePaths: Partial<Record<EventType, string>> = {
  pr_opened: '/pulls/:number',
  pr_merged: '/pulls/:number',
  pr_closed: '/pulls/:number',
  pr_reopened: '/pulls/:number',
  issue_opened: '/issues/:number',
  issue_closed: '/issues/:number',
  issue_reopened: '/issues/:number',
  issue_comment: '/issues/comments/:id',
  review: '/pulls/:number/reviews/:id',
  review_comment: '/pulls/comments/:id',
  commit: '/commits/:sha',
  release: '/releases/:id',
}

export function resourcePath({ type, resource }: TimelineEvent): string | undefined {
  const fields = new Map<string, unknown>(Object.entries(resource))
  return resourcePaths[type]?.replace(/:(\w+)/g, (_, field: string) =>
    String(fields.get(field)),
  )
}

// Actions in the same group are described by the same record.
export function resourceGroup(event: TimelineEvent): string | undefined {
  const path = resourcePath(event)
  return path && repositoryKey(event.repository) + caseless(path)
}

function payloadOf({ payload }: JsonObject): JsonObject {
  const value = typeof payload === 'string' ? parsedSourceJson(payload) : payload
  return isSourceObject(value) ? value : {}
}

const isList = (value: unknown): value is unknown[] => Array.isArray(value)

function candidates(record: JsonObject): JsonObject[] {
  const payload = payloadOf(record)
  const { pull_request, issue, comment, review, release } = payload
  const lists = [payload.commits, record.commits].filter(isList)
  const values = [record, pull_request, issue, comment, review, release, ...lists.flat()]
  return values.filter(isSourceObject)
}

function matchCommit(sha: string, candidate: JsonObject): Found | undefined {
  const { sha: found, commit } = candidate
  if (typeof found !== 'string' || caseless(found) !== caseless(sha)) return undefined
  const { message } = isSourceObject(commit) ? commit : candidate
  return typeof message === 'string' ? { text: message } : undefined
}

const lineSchema = z.number().int().positive().safe()

function placeOf({ path, line, original_line }: JsonObject): Found['place'] {
  const lines = [line, original_line].flatMap(
    (value) => lineSchema.safeParse(value).data ?? [],
  )
  return {
    ...(typeof path === 'string' && path.trim() ? { path: path.slice(0, 1000) } : {}),
    ...(lines.length ? { line: lines[0] } : {}),
  }
}

function isBody(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function authorOf({ type }: TimelineEvent, { author, user }: JsonObject): unknown {
  return type === 'release' ? author : user
}

function matchBody(event: TimelineEvent, candidate: JsonObject): Found | undefined {
  const { body } = candidate
  const author = authorOf(event, candidate)
  if (!isBody(body)) return undefined
  if (!isSourceObject(author) || !describes(candidate, event.resource)) return undefined
  const found = { text: body, authorId: author.id }
  return event.type === 'review_comment' ? { ...found, place: placeOf(candidate) } : found
}

function describes(candidate: JsonObject, resource: JsonObject): boolean {
  const field = 'id' in resource ? 'id' : 'number'
  return String(candidate[field]) === String(resource[field])
}

// Gives nothing for a record without the text that the page displays.
export function resourceRecord(
  event: TimelineEvent,
  record: JsonObject,
): Found | undefined {
  const { resource } = event
  const [found] = candidates(record).flatMap((candidate) => {
    const match =
      'sha' in resource
        ? matchCommit(resource.sha, candidate)
        : matchBody(event, candidate)
    return match ?? []
  })
  return found
}

export function writtenBySubject({ type }: TimelineEvent, { authorId }: Found): boolean {
  return type === 'commit' || authorId === subjectId
}
