import type { TimelineEvent } from '../../src/timeline/events'

import { action, project } from './context-activity'
import { publicRepo } from './context-github-fakes'
import { contextStores, renan } from './context-store'
import { githubClient, type ClientOptions, type Routes } from './github-routes'

const temporaryStore = contextStores()

export const now = Date.parse('2026-12-21T12:00:00Z')

export const second = { id: 43, name: 'example/second' }

export const issues = [project, second].map((place) =>
  action('issue_opened', { number: 3 }, place),
)

export const described = { number: 3, user: renan, body: 'Text' }

export const replies: Routes = {
  '/repos/example/project': publicRepo(42, 'example/project'),
  '/repos/example/project/issues/3': described,
  '/repos/example/second': publicRepo(43, 'example/second'),
  '/repos/example/second/issues/3': described,
}

export function clientFor(answers: Routes, limits: ClientOptions = {}) {
  const { client, calls } = githubClient(answers, { now: () => now, ...limits })
  return { client, asked: () => calls.map(({ path }) => path) }
}

export const newStore = (
  events: TimelineEvent[],
): ReturnType<typeof temporaryStore>['store'] => {
  let minutes = 0
  const { store } = temporaryStore(() => new Date(now + 60_000 * minutes++).toISOString())
  store.update({ events })
  return store
}
