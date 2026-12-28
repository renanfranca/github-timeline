import type { JsonObject } from './adapters/github-rest'
import type { Evidence } from './evidence'
import { sourceTimestamp } from './normalize-primitives'

type DetailTarget = { record: JsonObject; path: string; sufficient: boolean }

export async function enrichDetail(
  evidence: Evidence,
  gaps: string[],
  { record, path, sufficient }: DetailTarget,
): Promise<JsonObject> {
  if (sufficient) return record
  try {
    return { ...(await evidence.detail(path)), ...record }
  } catch {
    gaps.push('optional-detail-unavailable')
    return record
  }
}

export function timeOr(value: unknown, fallback: string): string {
  return value ? sourceTimestamp(value) : fallback
}
