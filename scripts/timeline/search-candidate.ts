import { number, object, text, type JsonObject } from './adapters/github-rest'
import type { Candidate } from './known-events'
import type { SearchAction } from './normalize-primitives'
import { hitRepository } from './search-repository'

export function pullRequestOf(hit: JsonObject): JsonObject {
  return object(hit.pull_request ?? {})
}

export function actionTimeOf(hit: JsonObject, action: SearchAction): unknown {
  if (action === 'commit') return object(object(hit.commit ?? {}).author ?? {}).date
  return action === 'pr_merged' ? pullRequestOf(hit).merged_at : hit.created_at
}

function participantId(value: unknown): number | undefined {
  return value ? number(object(value).id) : undefined
}

function keyOf(hit: JsonObject, action: SearchAction): string {
  return action === 'commit' ? text(hit.sha).toLowerCase() : String(number(hit.number))
}

function accountsOf(
  hit: JsonObject,
  action: SearchAction,
): Pick<Candidate, 'actorId' | 'authorId'> {
  const authorId = participantId(action === 'commit' ? hit.author : hit.user)
  if (action !== 'pr_merged') return { actorId: authorId, authorId }
  return { actorId: participantId(pullRequestOf(hit).merged_by), authorId }
}

export function candidateOf(hit: JsonObject, action: SearchAction): Candidate {
  const key = keyOf(hit, action)
  const actionTime = actionTimeOf(hit, action)
  return {
    repository: hitRepository(hit, action),
    type: action,
    resourceKey: key,
    ref: { source: 'rest-search', id: action + ':' + key },
    ...accountsOf(hit, action),
    timestamp: typeof actionTime === 'string' ? actionTime : undefined,
  }
}
