import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'

import { json } from './public-activity'

export type RecordedCall = {
  path: string
  query: string
  page: string
  authenticated: boolean
  etag: string | null
  url: URL
}
export type Routes = Record<string, unknown>
export type ClientOptions = Omit<
  NonNullable<ConstructorParameters<typeof GitHubRest>[0]>,
  'transport'
>
type Answer = (call: RecordedCall) => unknown

function recorded(input: string | URL | Request, init?: RequestInit): RecordedCall {
  const url = new URL(input instanceof Request ? input.url : input)
  const headers = new Headers(init?.headers)
  return {
    path: url.pathname,
    query: url.searchParams.get('q') ?? '',
    page: url.searchParams.get('page') ?? '1',
    authenticated: headers.has('authorization'),
    etag: headers.get('if-none-match'),
    url,
  }
}

function matchesPath(pattern: string, path: string): boolean {
  const [start, end] = pattern.split('*')
  if (end === undefined) return path === pattern
  return path.startsWith(start) && path.endsWith(end)
}

function matchesWord(
  word: string,
  { query, page, authenticated }: RecordedCall,
): boolean {
  if (word === 'anonymous') return !authenticated
  return word.startsWith('page=') ? word === 'page=' + page : query.includes(word)
}

// A route is a path, where one * stands for any text, and the words that the request must
// have: part of its search, its page or anonymous. For example '/search/issues is:pr page=2'.
function matches(route: string, call: RecordedCall): boolean {
  const [path, ...words] = route.split(' ')
  return matchesPath(path, call.path) && words.every((word) => matchesWord(word, call))
}

function response(answer: unknown, call: RecordedCall): Response {
  const body = typeof answer === 'function' ? (answer as Answer)(call) : answer
  return body instanceof Response ? body.clone() : json(body)
}

// Answers with the first route that matches each request, and 404 when none does. A route
// holds a JSON value, a response, or a function of the request that returns either.
export function githubClient(
  tables: Routes | Routes[],
  options: ClientOptions = {},
  calls: RecordedCall[] = [],
): { client: GitHubRest; calls: RecordedCall[] } {
  const routes = [tables].flat().flatMap((table) => Object.entries(table))
  const client = new GitHubRest({
    sleep: () => Promise.resolve(),
    ...options,
    transport: async (input, init) => {
      const call = recorded(input, init)
      calls.push(call)
      const found = routes.find(([route]) => matches(route, call))
      return found ? response(found[1], call) : new Response(null, { status: 404 })
    },
  })
  return { client, calls }
}

export const reply = (
  status: number,
  headers?: Record<string, string>,
  body?: unknown,
): Response => new Response(body ? JSON.stringify(body) : null, { status, headers })
