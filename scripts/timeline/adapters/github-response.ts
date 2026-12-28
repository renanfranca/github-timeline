import { z } from 'zod'

const maxBodyBytes = 64 * 1024 * 1024
const maxNoticeBytes = 8191
const secondaryNoticeSchema = z.object({
  message: z.string().regex(/secondary rate limit/i),
})

export class GitHubError extends Error {
  constructor(
    readonly status: number,
    readonly retryAt?: number,
  ) {
    super(
      status === 0 ? 'GitHub transport failed' : `GitHub request failed (HTTP ${status})`,
    )
  }
}

async function decodeBounded(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxBytes: number,
  decoder: TextDecoder,
): Promise<string> {
  let bytes = 0
  let body = ''
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    bytes += chunk.value.length
    if (bytes > maxBytes) throw new Error('GitHub response exceeds bounded size')
    body += decoder.decode(chunk.value, { stream: true })
  }
  return body + decoder.decode()
}

async function readBounded(
  response: Response,
  maxBytes: number,
  decoder: TextDecoder,
): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Missing GitHub response body')
  try {
    return await decodeBounded(reader, maxBytes, decoder)
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export function boundedBody(response: Response): Promise<string> {
  return readBounded(response, maxBodyBytes, new TextDecoder('utf-8', { fatal: true }))
}

async function announcesSecondaryLimit(response: Response): Promise<boolean> {
  const notice = await readBounded(response, maxNoticeBytes, new TextDecoder())
    .then((body): unknown => JSON.parse(body))
    .catch(() => undefined)
  return secondaryNoticeSchema.safeParse(notice).success
}

export async function rateLimited(response: Response): Promise<boolean> {
  if (response.status === 429) return true
  if (response.status !== 403) return false
  return (
    response.headers.get('x-ratelimit-remaining') === '0' ||
    response.headers.has('retry-after') ||
    (await announcesSecondaryLimit(response))
  )
}

export function rateLimitDeadline(headers: Headers, now: number): number {
  const retry = String(headers.get('retry-after'))
  const retryTime = /^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry)
  if (Number.isFinite(retryTime)) return retryTime
  const reset = Number(headers.get('x-ratelimit-reset')) * 1000
  const exhausted = headers.get('x-ratelimit-remaining') === '0'
  return exhausted && reset > now ? reset : now + 60_000
}
