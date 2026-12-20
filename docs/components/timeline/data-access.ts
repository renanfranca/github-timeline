import { withBase } from 'vitepress'
import { manifestSchema, monthlySchema, type Manifest, type MonthEntry } from '../../../src/timeline/dataset'
import type { TimelineEvent } from '../../../src/timeline/events'

async function fetchText(filename: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(withBase('/data/' + filename), { signal, cache: 'no-cache' })
  if (!response.ok) throw new Error('Data request failed')
  return response.text()
}

export async function getManifest(signal: AbortSignal): Promise<Manifest> {
  return manifestSchema.parse(JSON.parse(await fetchText('manifest.json', signal)))
}

export async function getMonth(entry: MonthEntry, signal: AbortSignal): Promise<TimelineEvent[]> {
  const text = await fetchText(entry.filename, signal)
  const bytes = new TextEncoder().encode(text)
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), value => value.toString(16).padStart(2, '0')).join('')
  if (hash !== entry.digest) throw new Error('Monthly data digest mismatch')
  const data = monthlySchema.parse(JSON.parse(text))
  if (data.month !== entry.month || data.events.length !== entry.count) throw new Error('Monthly data mismatch')
  return data.events
}
