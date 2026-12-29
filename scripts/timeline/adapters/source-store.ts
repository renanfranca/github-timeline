import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { z } from 'zod'

import { digestSchema, serialize } from '../../../src/timeline/dataset'
import { monthSchema } from '../../../src/timeline/events'

import {
  captureKey,
  indexSchema,
  joinEntries,
  recordBytes,
  recordSchema,
  sourceEntry,
  type Capture,
  type SourceEntry,
  type StoredCapture,
} from './source-capture'
import { parseSourceJson } from './source-json'
import { digest } from './stored-files'

export type { Capture, StoredCapture } from './source-capture'
export { isSourceObject, parseSourceJson } from './source-json'

export const sourceIndexesSchema = z.record(monthSchema, digestSchema)
type SourceIndexes = z.infer<typeof sourceIndexesSchema>
type Directory = 'source-indexes' | 'source-objects'

export class SourceStore {
  constructor(
    private readonly root: string,
    private readonly write: (path: string, bytes: string) => void,
  ) {}

  read(indexes: SourceIndexes): StoredCapture[] {
    return Object.entries(indexes).flatMap(([month, hash]) => this.readMonth(month, hash))
  }

  private readMonth(month: string, hash: string): StoredCapture[] {
    const stored = this.readObject('source-indexes', hash)
    const entries = indexSchema.parse(JSON.parse(stored))
    if (entries.some((entry) => !entry.day.startsWith(month))) {
      throw new Error('Invalid source month')
    }
    if (new Set(entries.map(captureKey)).size < entries.length) {
      throw new Error('Duplicate source capture')
    }
    return entries.map((entry) => {
      const record = parseSourceJson(this.readObject('source-objects', entry.digest))
      return { ...entry, record: recordSchema.parse(record) }
    })
  }

  private readObject(directory: Directory, hash: string): string {
    const bytes = readFileSync(join(this.root, directory, hash + '.json'))
    if (digest(bytes) !== hash) throw new Error('Source digest mismatch: ' + hash)
    return bytes.toString()
  }

  private writeObject(directory: Directory, bytes: string): string {
    const hash = digest(bytes)
    const file = join(this.root, directory, hash + '.json')
    if (!existsSync(file)) this.write(file, bytes)
    return hash
  }

  stage(previous: StoredCapture[], incoming: Capture[]): SourceIndexes {
    const entries = new Map<string, SourceEntry>()
    for (const capture of previous) {
      const entry = sourceEntry(capture, capture.digest)
      entries.set(captureKey(entry), entry)
    }
    for (const capture of incoming) {
      const hash = this.writeObject('source-objects', recordBytes(capture.record))
      const entry = sourceEntry(capture, hash)
      const key = captureKey(entry)
      const old = entries.get(key)
      entries.set(key, old ? joinEntries(old, entry) : entry)
    }
    return this.writeIndexes([...entries.values()])
  }

  private writeIndexes(entries: SourceEntry[]): SourceIndexes {
    const ordered = entries
      .map((entry) => ({ entry, key: captureKey(entry) }))
      .sort((first, second) => first.key.localeCompare(second.key))
      .map(({ entry }) => entry)
    const months = [...new Set(entries.map((entry) => entry.day.slice(0, 7)))].sort()
    return Object.fromEntries(
      months.map((month) => {
        const group = ordered.filter((entry) => entry.day.startsWith(month))
        return [month, this.writeObject('source-indexes', serialize(group))]
      }),
    )
  }

  check(indexes: SourceIndexes, captures: StoredCapture[], prune: boolean): void {
    const records = captures.map((capture) => capture.digest)
    this.checkDirectory('source-indexes', Object.values(indexes), prune)
    this.checkDirectory('source-objects', records, prune)
  }

  private checkDirectory(directory: Directory, hashes: string[], prune: boolean): void {
    const path = join(this.root, directory)
    if (!existsSync(path)) return
    const active = new Set(hashes.map((hash) => hash + '.json'))
    for (const file of readdirSync(path).filter((name) => !active.has(name))) {
      if (!prune) throw new Error('Unreferenced source object: ' + file)
      rmSync(join(path, file))
    }
  }
}
