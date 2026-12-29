import { GitHubRest } from '../../scripts/timeline/adapters/github-rest'

type Answer = () => Response
type Call = { url: string; init?: RequestInit }
type ClientOptions = ConstructorParameters<typeof GitHubRest>[0]

export const startedAt = Date.parse('2026-12-20T12:00:00Z')

// Answers each request in order, repeating the last answer, on a clock that only pauses advance.
export function scriptedGitHub(
  answers: Answer[],
  options: ClientOptions = {},
): { client: GitHubRest; calls: Call[]; pauses: number[] } {
  const calls: Call[] = []
  const pauses: number[] = []
  let now = startedAt
  const client = new GitHubRest({
    now: () => now,
    sleep: (ms) => {
      pauses.push(ms)
      now += ms
      return Promise.resolve()
    },
    transport: (input, init) => {
      const answer = answers[Math.min(calls.length, answers.length - 1)]
      calls.push({ url: input instanceof Request ? input.url : String(input), init })
      return Promise.resolve(answer())
    },
    ...options,
  })
  return { client, calls, pauses }
}

export const status =
  (code: number, headers: Record<string, string> = {}, body: BodyInit | null = null) =>
  (): Response =>
    new Response(body, { status: code, headers })

// The client gives up after its third attempt.
export const thirdAttempt = { pauses: [250, 500], calls: 3 }

type Outcome = { body?: unknown; failure?: string; pauses: number[]; calls: number }

export async function outcomeOf(answers: Answer[]): Promise<Outcome> {
  const { client, calls, pauses } = scriptedGitHub(answers)
  const result = await client.request('/repos/example/project').then(
    ({ body }) => ({ body }),
    (error: unknown) => ({ failure: (error as Error).message }),
  )
  return { ...result, pauses, calls: calls.length }
}
