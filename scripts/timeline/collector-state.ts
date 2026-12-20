import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import type { CollectorState } from './synchronize'

const eventPage = z.url().refine(value => {
  const url = new URL(value)
  return url.origin === 'https://api.github.com' &&
    ['/users/renanfranca/events/public', '/user/6011616/events/public'].includes(url.pathname) &&
    !url.username && !url.password && !url.hash &&
    [...url.searchParams.entries()].every(([key, value]) => ['page', 'per_page'].includes(key) && /^\d+$/.test(value))
}, 'Invalid Events pagination address')
const page = z.strictObject({
  url: eventPage,
  etag: z.string().max(512).optional(),
  next: eventPage.optional(),
  count: z.number().int().min(0).max(100),
  reasons: z.array(z.string().max(100)),
})
const schema = z.strictObject({
  poll: z.strictObject({
    from: z.iso.date(), to: z.iso.date(), pages: z.array(page).max(3),
    nextPollAt: z.number(), lastSuccessfulAt: z.number(),
  }).optional(),
  visibilityCursor: z.string().max(250).optional(),
  visibilityChecked: z.array(z.string().max(250)).optional(),
  retryAt: z.number().nonnegative().optional(),
})
export const collectorStateSchema = schema
const path = '.timeline-state/state.json'
export function readCollectorState(): CollectorState {
  try { return schema.parse(JSON.parse(readFileSync(path, 'utf8'))) } catch { return {} }
}
export function saveCollectorState(state: CollectorState) {
  mkdirSync('.timeline-state', { recursive: true })
  const temporary = path + '.' + process.pid + '.tmp'
  writeFileSync(temporary, JSON.stringify(schema.parse(state), null, 2) + '\n', { mode: 0o600 })
  renameSync(temporary, path)
}
