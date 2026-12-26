import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import type { CollectorState } from './synchronize'

export const collectorStateSchema = z.strictObject({
  poll: z.strictObject({ nextPollAt: z.number().nonnegative() }).optional(),
  retryAt: z.number().nonnegative().optional(),
  publicRetryAt: z.number().nonnegative().optional(),
})
const path = '.timeline-state/state.json'

export function readCollectorState(): CollectorState {
  try { return collectorStateSchema.parse(JSON.parse(readFileSync(path, 'utf8'))) } catch { return {} }
}

export function saveCollectorState(state: CollectorState) {
  mkdirSync('.timeline-state', { recursive: true })
  const temporary = path + '.' + process.pid + '.tmp'
  writeFileSync(temporary, JSON.stringify(collectorStateSchema.parse(state), null, 2) + '\n', { mode: 0o600 })
  renameSync(temporary, path)
}
