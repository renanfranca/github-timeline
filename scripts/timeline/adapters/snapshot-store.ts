import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync,
  renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { coverageSchema, emptyManifest, manifestSchema, monthlySchema, monthFilename, serialize, type Coverage, type Manifest } from '../../../src/timeline/dataset'
import { compareEvents, compareText, type TimelineEvent } from '../../../src/timeline/events'
import { reconcile } from '../../../src/timeline/reconcile'
import { civilDate, parsePeriod, periodMonths } from '../../../src/timeline/calendar'

export function digest(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

function atomicWrite(file: string, contents: string): void {
  mkdirSync(dirname(file), { recursive: true })
  const temporary = file + '.' + randomUUID() + '.tmp'
  const fd = openSync(temporary, 'wx')
  try {
    writeFileSync(fd, contents)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  try {
    renameSync(temporary, file)
    const directory = openSync(dirname(file), 'r')
    try { fsyncSync(directory) } finally { closeSync(directory) }
  } finally {
    rmSync(temporary, { force: true })
  }
}

export type Snapshot = { manifest: Manifest; events: TimelineEvent[] }
export type Update = {
  events?: TimelineEvent[]
  coverage?: Coverage[]
  removeIds?: string[]
  gaps?: string[]
  successful?: boolean
}

export class SnapshotStore {
  constructor(readonly root = 'timeline-data', private readonly clock = () => new Date().toISOString()) {}

  private get manifestPath() { return join(this.root, 'manifest.json') }
  private get objectsPath() { return join(this.root, 'objects') }

  private locked<T>(operation: () => T): T {
    mkdirSync(this.root, { recursive: true })
    // The child acquires an OS lock on the inherited open file description.
    // The parent holds it until closing the descriptor, including on process death.
    const fd = openSync(join(this.root, '.lock'), 'a')
    try {
      const result = spawnSync('flock', ['-x', '-w', '15', '3'], { stdio: ['ignore', 'pipe', 'pipe', fd] })
      if (result.status !== 0) throw new Error('Cannot acquire snapshot lock; retry when the writer exits (util-linux flock required)')
      return operation()
    } finally {
      closeSync(fd)
    }
  }

  initialize(): void {
    this.locked(() => {
      mkdirSync(this.objectsPath, { recursive: true })
      if (!existsSync(this.manifestPath)) atomicWrite(this.manifestPath, serialize(emptyManifest))
    })
  }

  private readUnlocked(requireClean = false): Snapshot {
    const manifest = manifestSchema.parse(JSON.parse(readFileSync(this.manifestPath, 'utf8')))
    const events: TimelineEvent[] = []
    const ids = new Set<string>()
    const active = new Set<string>()
    for (const entry of manifest.months) {
      const name = entry.digest + '.json'
      active.add(name)
      const bytes = readFileSync(join(this.objectsPath, name))
      if (digest(bytes) !== entry.digest) throw new Error('Monthly digest mismatch: ' + entry.month)
      const monthly = monthlySchema.parse(JSON.parse(bytes.toString('utf8')))
      if (monthly.month !== entry.month || monthly.events.length !== entry.count) throw new Error('Monthly manifest mismatch: ' + entry.month)
      for (const event of monthly.events) {
        if (ids.has(event.id)) throw new Error('Duplicate event ID across months')
        ids.add(event.id)
        events.push(event)
      }
    }
    if (manifest.months.some((entry, index) => index > 0 && manifest.months[index - 1].month <= entry.month)) throw new Error('Manifest months out of order')
    if (requireClean && existsSync(this.objectsPath) && readdirSync(this.objectsPath).some(name => !active.has(name))) throw new Error('Unreferenced snapshot objects; prepare or recover the store')
    return { manifest, events: events.sort(compareEvents) }
  }

  read(): Snapshot {
    return this.locked(() => this.readUnlocked())
  }

  validate(): Snapshot {
    return this.locked(() => this.readUnlocked(true))
  }

  private prune(manifest: Manifest): void {
    mkdirSync(this.objectsPath, { recursive: true })
    const active = new Set(manifest.months.map(entry => entry.digest + '.json'))
    for (const entry of readdirSync(this.objectsPath)) {
      if (!active.has(entry)) rmSync(join(this.objectsPath, entry), { force: true })
    }
    for (const entry of readdirSync(this.root)) {
      if (entry.endsWith('.tmp')) rmSync(join(this.root, entry), { force: true })
    }
  }

  recover(): Snapshot {
    return this.locked(() => {
      const snapshot = this.readUnlocked()
      this.prune(snapshot.manifest)
      return snapshot
    })
  }

  update(update: Update, checkpoint?: (phase: 'staged' | 'committed') => void): Snapshot {
    return this.locked(() => {
      const previous = this.readUnlocked()
      this.prune(previous.manifest)
      const removed = new Set(update.removeIds ?? [])
      const result = reconcile(previous.events.filter(event => !removed.has(event.id)), (update.events ?? []).filter(event => !removed.has(event.id)))
      const coverages = new Map<string, Coverage[]>()
      for (const entry of previous.manifest.months) {
        if (entry.coverage.length) coverages.set(entry.month, entry.coverage)
      }
      for (const item of update.coverage ?? []) {
        const coverage = coverageSchema.parse(item)
        for (const month of periodMonths(parsePeriod(new URLSearchParams({ from: coverage.from, to: coverage.to }), ''))) {
          const old = coverages.get(month) ?? []
          const period = parsePeriod(new URLSearchParams({ month }), '')
          const clipped = { ...coverage, from: coverage.from > period.from ? coverage.from : period.from, to: coverage.to < period.to ? coverage.to : period.to }
          const preserved = old.flatMap(other => {
            if (other.source !== clipped.source || other.to < clipped.from || other.from > clipped.to) return [other]
            const remaining: Coverage[] = []
            if (other.from < clipped.from) remaining.push({ ...other, to: civilDate(clipped.from).subtract({ days: 1 }).toString() })
            if (other.to > clipped.to) remaining.push({ ...other, from: civilDate(clipped.to).add({ days: 1 }).toString() })
            return remaining
          })
          coverages.set(month, [...preserved, clipped])
        }
      }
      const groups = new Map<string, TimelineEvent[]>()
      for (const event of result.events) {
        const month = event.localDate.slice(0, 7)
        const group = groups.get(month) ?? []
        group.push(event)
        groups.set(month, group)
      }
      const months = [...new Set([...coverages.keys(), ...groups.keys()])].sort().reverse().map(month => {
        const events = groups.get(month) ?? []
        const data = serialize(monthlySchema.parse({ version: 1, month, events }))
        const hash = digest(data)
        const file = join(this.objectsPath, hash + '.json')
        if (!existsSync(file)) atomicWrite(file, data)
        const coverage = (coverages.get(month) ?? []).sort((a, b) => compareText(a.source + a.from + a.to, b.source + b.from + b.to))
        return { month, filename: monthFilename(month), digest: hash, count: events.length, coverage }
      })
      const gaps = [...new Set([...(update.gaps ?? previous.manifest.gaps), ...result.conflicts.map(() => 'Unresolved event identity conflict')])].sort()
      const unchanged = serialize(months) === serialize(previous.manifest.months) && serialize(gaps) === serialize(previous.manifest.gaps)
      const manifest = manifestSchema.parse({ version: 1, months, gaps, lastUpdated: unchanged || update.successful === false ? previous.manifest.lastUpdated : this.clock() })
      checkpoint?.('staged')
      if (!unchanged) atomicWrite(this.manifestPath, serialize(manifest))
      checkpoint?.('committed')
      this.prune(manifest)
      return this.readUnlocked(true)
    })
  }

  prepare(target = 'docs/public/data'): Snapshot {
    return this.locked(() => {
      const snapshot = this.readUnlocked()
      this.prune(snapshot.manifest)
      const staging = target + '.' + randomUUID() + '.tmp'
      try {
        atomicWrite(join(staging, 'manifest.json'), serialize(snapshot.manifest))
        for (const entry of snapshot.manifest.months) {
          atomicWrite(join(staging, entry.filename), readFileSync(join(this.objectsPath, entry.digest + '.json'), 'utf8'))
        }
        rmSync(target, { recursive: true, force: true })
        renameSync(staging, target)
      } finally {
        rmSync(staging, { recursive: true, force: true })
      }
      return snapshot
    })
  }
}
