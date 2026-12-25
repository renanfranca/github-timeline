export async function secondaryLimit(response: Response): Promise<boolean> {
  const reader = response.body?.getReader()
  if (!reader) return false
  const decoder = new TextDecoder()
  let bytes = 0
  let message = ''
  try {
    while (bytes < 8192) {
      const { done, value } = await reader.read()
      if (done) {
        const data = JSON.parse(message + decoder.decode())
        return typeof data.message === 'string' && /secondary rate limit/i.test(data.message)
      }
      bytes += value.length
      if (bytes > 8192) return false
      message += decoder.decode(value, { stream: true })
    }
  } catch { return false }
  finally { await reader.cancel().catch(() => {}) }
  return false
}

export async function boundedBody(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Missing GitHub response body')
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let body = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return body + decoder.decode()
      bytes += value.length
      if (bytes > 64 * 1024 * 1024) throw new Error('GitHub response exceeds bounded size')
      body += decoder.decode(value, { stream: true })
    }
  } finally { await reader.cancel().catch(() => {}) }
}

export function rateLimitDeadline(headers: Headers, now: () => number): number {
  const remaining = headers.get('x-ratelimit-remaining')
  const retry = headers.get('retry-after')
  const retryTime = retry && /^\d+$/.test(retry) ? now() + Number(retry) * 1000 : retry ? Date.parse(retry) : NaN
  const reset = Number(headers.get('x-ratelimit-reset')) * 1000
  return Number.isFinite(retryTime) ? retryTime : remaining === '0' && reset > now() ? reset : now() + 60000
}
