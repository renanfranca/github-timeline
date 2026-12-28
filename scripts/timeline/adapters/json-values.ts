import { z } from 'zod'

import { isSourceObject } from './source-store'

export type JsonObject = Record<string, unknown>

export function object(value: unknown): JsonObject {
  if (!isSourceObject(value)) throw new Error('Expected a JSON object')
  return value
}

export function array(value: unknown): unknown[] {
  return z.array(z.unknown()).parse(value)
}

export function text(value: unknown): string {
  return z.string().min(1).max(2048).parse(value)
}

export function number(value: unknown): number {
  const digits = typeof value === 'string' && /^\d+$/.test(value)
  return z
    .number()
    .int()
    .positive()
    .safe()
    .parse(digits ? Number(value) : value)
}
