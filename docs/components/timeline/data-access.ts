import { withBase } from 'vitepress'

import {
  detailFileSchema,
  manifestSchema,
  publicMonthlySchema,
  publicVersion,
  repositoryFileSchema,
  UnsupportedVersionError,
  type Detail,
  type Manifest,
  type MonthEntry,
  type PublicEvent,
  type RepositoryEntry,
} from '../../../src/timeline/dataset'

async function fetchText(filename: string, signal?: AbortSignal): Promise<string> {
  const response = await fetch(withBase('/data/' + filename), {
    signal,
    cache: 'no-cache',
  })
  if (!response.ok) throw new Error('Data request failed')
  return response.text()
}

async function verified(
  filename: string,
  expected: string,
  signal?: AbortSignal,
): Promise<string> {
  const text = await fetchText(filename, signal)
  const bytes = new TextEncoder().encode(text)
  const hash = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (value) => value.toString(16).padStart(2, '0'),
  ).join('')
  if (hash !== expected) throw new Error('Public data digest mismatch')
  return text
}

export async function getManifest(signal: AbortSignal): Promise<Manifest> {
  const raw: unknown = JSON.parse(await fetchText('manifest.json', signal))
  if (
    raw === null ||
    typeof raw !== 'object' ||
    !('version' in raw) ||
    raw.version !== publicVersion
  ) {
    throw new UnsupportedVersionError()
  }
  return manifestSchema.parse(raw)
}

export async function getMonth(
  entry: MonthEntry,
  signal: AbortSignal,
): Promise<PublicEvent[]> {
  const raw: unknown = JSON.parse(await verified(entry.filename, entry.digest, signal))
  const data = publicMonthlySchema.parse(raw)
  if (data.month !== entry.month || data.events.length !== entry.count) {
    throw new Error('Monthly data mismatch')
  }
  return data.events
}

export async function getDetails(entry: MonthEntry): Promise<Map<string, Detail>> {
  if (!entry.details) throw new Error('No published details for this month')
  const raw: unknown = JSON.parse(
    await verified(entry.details.filename, entry.details.digest),
  )
  const data = detailFileSchema.parse(raw)
  if (data.month !== entry.month || data.details.length !== entry.details.count) {
    throw new Error('Detail data mismatch')
  }
  return new Map(data.details.map((detail) => [detail.id, detail]))
}

export async function getRepositories(manifest: Manifest): Promise<RepositoryEntry[]> {
  if (!manifest.repositories) return []
  const raw: unknown = JSON.parse(
    await verified(manifest.repositories.filename, manifest.repositories.digest),
  )
  return repositoryFileSchema.parse(raw).repositories
}
