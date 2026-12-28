import { subjectId, subjectLogin } from '../../src/timeline/events'

import type { GitHubRest } from './adapters/github-rest'

export const subjectSince = '2013-11-22T16:03:44Z'

export async function isSubjectAccount(client: GitHubRest): Promise<boolean> {
  const { login, id, created_at: since } = await client.detail('/users/renanfranca')
  return login === subjectLogin && id === subjectId && since === subjectSince
}
