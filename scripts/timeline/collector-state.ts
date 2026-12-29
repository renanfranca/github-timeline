import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { z } from 'zod'

import type { CollectorState } from './acquisition'

export const collectorStateSchema = z.strictObject({
  poll: z.strictObject({ nextPollAt: z.number().nonnegative() }).optional(),
  retryAt: z.number().nonnegative().optional(),
  publicRetryAt: z.number().nonnegative().optional(),
})

// The state only avoids requests that would be refused, so losing it is harmless.
export function readCollectorState(file: string): CollectorState {
  try {
    return collectorStateSchema.parse(JSON.parse(readFileSync(file).toString()))
  } catch {
    return {}
  }
}

export function saveCollectorState(file: string, state: CollectorState): void {
  mkdirSync(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  const contents = JSON.stringify(collectorStateSchema.parse(state), null, 2)
  writeFileSync(temporary, contents + '\n', { mode: 0o600 })
  renameSync(temporary, file)
}
