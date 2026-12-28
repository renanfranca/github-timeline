import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'

import { json } from './public-activity'

export function routedClient(routes: Record<string, unknown> = {}): {
  client: GitHubRest
  paths: string[]
} {
  const paths: string[] = []
  const client = new GitHubRest({
    sleep: () => Promise.resolve(),
    transport: (input) => {
      const { pathname } = new URL(input instanceof Request ? input.url : input)
      paths.push(pathname)
      const found = pathname in routes
      return Promise.resolve(
        found ? json(routes[pathname]) : new Response(null, { status: 404 }),
      )
    },
  })
  return { client, paths }
}
