import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  SnapshotStore,
  type Snapshot,
} from '../../scripts/timeline/adapters/snapshot-store'
import type { Capture } from '../../scripts/timeline/adapters/source-store'

type Fields = Record<string, unknown>

export function initializedStore(root: string): SnapshotStore {
  const store = new SnapshotStore(root, () => '2026-12-20T13:00:00Z')
  store.initialize()
  return store
}

export function evidence(overrides: Partial<Capture> = {}): Capture {
  return {
    source: 'rest-events',
    identity: '900',
    day: '2026-11-30',
    capturedAt: '2026-12-20T12:00:00Z',
    kind: 'original',
    events: [],
    record: { id: '900' },
    ...overrides,
  }
}

export function patchManifest(root: string, patch: (manifest: Fields) => unknown): void {
  const path = join(root, 'manifest.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as Fields
  writeFileSync(path, JSON.stringify(patch(manifest)))
}

// Rewrites the only stored evidence index, with a digest that matches its new content.
export function rewriteIndex(
  root: string,
  { manifest }: Snapshot,
  change: (entries: Fields[]) => Fields[],
): void {
  const [[month, digest]] = Object.entries(manifest.sourceIndexes)
  const directory = join(root, 'source-indexes')
  const stored = readFileSync(join(directory, digest + '.json'), 'utf8')
  const bytes = JSON.stringify(change(JSON.parse(stored) as Fields[]))
  const changed = createHash('sha256').update(bytes).digest('hex')
  writeFileSync(join(directory, changed + '.json'), bytes)
  patchManifest(root, (current) => ({ ...current, sourceIndexes: { [month]: changed } }))
}

// A write that stops at the given phase, as when the process is killed.
export const interruptedAt = (expected: string) => (phase: string) => {
  if (phase === expected) throw new Error('interrupted')
}
