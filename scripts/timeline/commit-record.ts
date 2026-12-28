import { subjectId, type Source, type TimelineEvent } from '../../src/timeline/events'

import { object, text, type JsonObject } from './adapters/github-rest'
import type { KnownEvents } from './known-events'
import {
  authored,
  normalized,
  safeSubject,
  sourceLink,
  sourceTimestamp,
  type NormalizeContext,
} from './normalize-primitives'
import { WithheldResource } from './visibility'

type Repository = TimelineEvent['repository']

const shaPattern = /^[a-f0-9]{40,64}$/i

export function isSha(value: unknown): value is string {
  return shaPattern.test(String(value))
}

function firstLine(message: unknown): unknown {
  return typeof message === 'string' ? message.split(/\r?\n/, 1)[0] : message
}

function describedCommit(detail: JsonObject): {
  sha: string
  author: TimelineEvent['actor']
  timestamp: string
  message: unknown
} {
  const sha = text(detail.sha).toLowerCase()
  const author = authored(detail.author)
  const { author: signature, message } = object(detail.commit)
  const timestamp = sourceTimestamp(object(signature).date)
  return { sha, author, timestamp, message }
}

export function commitFromRecord(
  detail: JsonObject,
  repository: Repository,
  source: Source,
  known: KnownEvents,
): TimelineEvent | undefined {
  const { sha, author, timestamp, message } = describedCommit(detail)
  const ref = { source, id: 'commit:' + sha }
  const action = { repository, type: 'commit' as const, timestamp }
  const candidate = { ...action, resourceKey: sha, ref, authorId: subjectId }
  if (known.excluded(candidate)) return undefined
  const accepted = known.find(candidate)
  if (accepted) return accepted
  return normalized({
    ...action,
    id: ref.id,
    actor: author,
    author,
    relationship: 'author',
    resource: { sha },
    sourceRefs: [ref],
    url: sourceLink(detail.html_url, repository),
    subject: safeSubject(firstLine(message), 'Commit ' + sha),
  })
}

export async function commitFromDetail(
  context: NormalizeContext,
  repository: Repository,
  sha: string,
  source: Source,
): Promise<TimelineEvent | undefined> {
  if (!isSha(sha)) throw new WithheldResource()
  const { known, evidence } = context
  const resourceKey = sha.toLowerCase()
  const ref = { source, id: 'commit:' + sha }
  const action = { repository, type: 'commit' as const }
  const candidate = { ...action, resourceKey, ref, authorId: subjectId }
  if (known.excluded(candidate)) return undefined
  const accepted = known.find(candidate)
  if (accepted) return accepted
  const detail = await evidence.detail('/repos/' + repository.name + '/commits/' + sha)
  if (text(detail.sha).toLowerCase() !== resourceKey) throw new WithheldResource()
  return commitFromRecord(detail, repository, source, known)
}
