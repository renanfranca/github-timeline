import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync,
  renameSync, rmSync,
} from 'node:fs'
import { join } from 'node:path'
import { eligibleDay } from '../../../src/timeline/calendar'
import { emptyManifest, serialize } from '../../../src/timeline/dataset'
import { exportEvidence } from '../analysis-export'
import { projectSnapshot } from './snapshot-project'
import {
  atomicWrite, digest, emptyCollector, readSnapshot, storageSchema,
  type Snapshot, type StorageManifest, type Update,
} from './snapshot-storage'
import { prepareSnapshotUpdate } from './snapshot-update'
import { SourceStore } from './source-store'

export { digest, type Snapshot, type Update }

export class SnapshotStore {
  constructor(readonly root = 'timeline-data', private readonly clock = () => new Date().toISOString()) {}

  private get sourceStore() { return new SourceStore(this.root, atomicWrite) }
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
      if (!existsSync(this.manifestPath)) {
        atomicWrite(this.manifestPath, serialize(storageSchema.parse({
          ...emptyManifest,
          storageVersion: 5,
          sourceIndexes: {},
          analysisExclusions: [],
          window: { from: null, through: eligibleDay(this.clock()) },
          recentThrough: null,
          collector: emptyCollector,
        })))
      }
    })
  }

  private readUnlocked(requireClean = false): Snapshot {
    return readSnapshot(this.root, this.sourceStore, requireClean)
  }

  read(): Snapshot {
    return this.locked(() => this.readUnlocked())
  }

  validate(): Snapshot {
    return this.locked(() => this.readUnlocked(true))
  }

  private prune(manifest: StorageManifest): void {
    this.sourceStore.check(manifest.sourceIndexes, this.sourceStore.read(manifest.sourceIndexes), true)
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

  remove(id: string, checkpoint?: (phase: 'staged' | 'committed') => void): Snapshot {
    return this.update({ removeId: id }, checkpoint)
  }

  update(update: Update, checkpoint?: (phase: 'staged' | 'committed') => void): Snapshot & { conflicts: string[] } {
    return this.locked(() => {
      const previous = this.readUnlocked()
      this.prune(previous.manifest)
      const prepared = prepareSnapshotUpdate({
        previous, update, objectsPath: this.objectsPath, sourceStore: this.sourceStore, clock: this.clock,
      })
      if ('early' in prepared) return { ...previous, conflicts: [] }
      checkpoint?.('staged')
      if (!prepared.unchanged) atomicWrite(this.manifestPath, serialize(prepared.manifest))
      checkpoint?.('committed')
      this.prune(prepared.manifest)
      return { ...this.readUnlocked(true), conflicts: prepared.conflicts }
    })
  }

  rebuild(): Snapshot {
    return this.update({ rebuild: true })
  }

  export(period: { from: string; to: string }) {
    return this.locked(() => exportEvidence(this.readUnlocked(true), period))
  }

  validatePublic(target = 'docs/public/data'): string {
    return this.locked(() => {
      const files = projectSnapshot(this.readUnlocked(true), this.objectsPath)
      const visit = (directory: string, prefix = '') => {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
          const name = prefix + entry.name
          const path = join(directory, entry.name)
          if (entry.isDirectory() && [...files.keys()].some(file => file.startsWith(name + '/'))) visit(path, name + '/')
          else if (!entry.isFile() || !files.has(name)) throw new Error('Unexpected public data asset: ' + name)
        }
      }
      visit(target)
      for (const [name, bytes] of files) {
        if (!readFileSync(join(target, name)).equals(Buffer.from(bytes))) throw new Error('Public data differs from active snapshot: ' + name)
      }
      return digest(files.get('manifest.json')!)
    })
  }

  prepare(target = 'docs/public/data'): Snapshot {
    return this.locked(() => {
      const snapshot = this.readUnlocked()
      this.prune(snapshot.manifest)
      const staging = target + '.' + randomUUID() + '.tmp'
      try {
        for (const [name, bytes] of projectSnapshot(snapshot, this.objectsPath)) atomicWrite(join(staging, name), bytes)
        rmSync(target, { recursive: true, force: true })
        renameSync(staging, target)
      } finally {
        rmSync(staging, { recursive: true, force: true })
      }
      return snapshot
    })
  }
}
