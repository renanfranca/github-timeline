import { createHash } from 'node:crypto'

export const instant = '2026-11-30T12:09:08Z'
export const feedRef = { source: 'rest-events' as const, id: '800' }

// Removals are stored as digests, so the digested texts are a published format.
export const digest = (value: string): string =>
  createHash('sha256').update(value).digest('hex')

export const digestOf = (parts: unknown[]): string => digest(JSON.stringify(parts))
