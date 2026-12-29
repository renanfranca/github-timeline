import type { GitHubRest } from './adapters/github-rest'
import { Evidence } from './evidence'
import { KnownEvents } from './known-events'
import type { NormalizeContext } from './normalize-primitives'

export type ContextOptions = { known?: KnownEvents; evidence?: Evidence }

export function contextOf(
  client: GitHubRest,
  { known = new KnownEvents(), evidence = new Evidence(client) }: ContextOptions,
): NormalizeContext {
  return { client, known, evidence }
}
