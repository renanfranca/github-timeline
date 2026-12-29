import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { eligibleDay } from '../../../src/timeline/calendar'
import { emptyManifest, serialize } from '../../../src/timeline/dataset'
import { exportEvidence } from '../analysis-export'
import type { DayRange } from '../day-progress'

import { checkPublicFiles, replacePublicFiles } from './public-files'
import { withLock } from './snapshot-lock'
import { projectSnapshot } from './snapshot-project'
import {
  emptyCollector,
  storageSchema,
  type Snapshot,
  type StorageManifest,
  type Update,
} from './snapshot-schema'
import { checkUnreferenced, readSnapshot } from './snapshot-storage'
import { prepareSnapshotUpdate } from './snapshot-update'
import { SourceStore } from './source-store'
import { atomicWrite, digest } from './stored-files'

export { digest } from './stored-files'
export type { Snapshot, Update } from './snapshot-schema'

type Checkpoint = (phase: 'staged' | 'committed') => void

export class SnapshotStore {
  private readonly sourceStore: SourceStore
  private readonly manifestPath: string
  private readonly objectsPath: string

  constructor(
    readonly root: string,
    private readonly clock = (): string => new Date().toISOString(),
  ) {
    this.sourceStore = new SourceStore(root, atomicWrite)
    this.manifestPath = join(root, 'manifest.json')
    this.objectsPath = join(root, 'objects')
  }

  private locked<T>(operation: () => T): T {
    return withLock(this.root, operation)
  }

  initialize(): void {
    this.locked(() => {
      mkdirSync(this.objectsPath, { recursive: true })
      if (existsSync(this.manifestPath)) return
      this.commit(
        storageSchema.parse({
          ...emptyManifest,
          storageVersion: 5,
          sourceIndexes: {},
          analysisExclusions: [],
          window: { from: null, through: eligibleDay(this.clock()) },
          recentThrough: null,
          collector: emptyCollector,
        }),
      )
    })
  }

  private commit(manifest: StorageManifest): void {
    atomicWrite(this.manifestPath, serialize(manifest))
  }

  private readUnlocked(): Snapshot {
    return readSnapshot(this.root, this.sourceStore)
  }

  private readClean(): Snapshot {
    const snapshot = this.readUnlocked()
    checkUnreferenced(this.root, this.sourceStore, snapshot)
    return snapshot
  }

  private readPruned(): Snapshot {
    const snapshot = this.readUnlocked()
    this.prune(snapshot)
    return snapshot
  }

  read(): Snapshot {
    return this.locked(() => this.readUnlocked())
  }

  validate(): Snapshot {
    return this.locked(() => this.readClean())
  }

  recover(): Snapshot {
    return this.locked(() => this.readPruned())
  }

  private prune({ manifest, sources }: Snapshot): void {
    this.sourceStore.check(manifest.sourceIndexes, sources, true)
    const active = new Set(manifest.months.map((entry) => entry.digest + '.json'))
    mkdirSync(this.objectsPath, { recursive: true })
    const objects = readdirSync(this.objectsPath).filter((name) => !active.has(name))
    const leftovers = readdirSync(this.root).filter((name) => name.endsWith('.tmp'))
    for (const name of objects) rmSync(join(this.objectsPath, name))
    for (const name of leftovers) rmSync(join(this.root, name))
  }

  update(update: Update, checkpoint?: Checkpoint): Snapshot & { conflicts: string[] } {
    return this.locked(() => {
      const previous = this.readPruned()
      const { objectsPath, sourceStore, clock } = this
      const transition = { previous, update, objectsPath, sourceStore, clock }
      const prepared = prepareSnapshotUpdate(transition)
      if (!prepared) return { ...previous, conflicts: [] }
      const { manifest, unchanged, conflicts } = prepared
      checkpoint?.('staged')
      if (!unchanged) this.commit(manifest)
      checkpoint?.('committed')
      return { ...this.readPruned(), conflicts }
    })
  }

  remove(id: string, checkpoint?: Checkpoint): Snapshot {
    return this.update({ removeId: id }, checkpoint)
  }

  rebuild(): Snapshot {
    return this.update({ rebuild: true })
  }

  export(period: DayRange): ReturnType<typeof exportEvidence> {
    return this.locked(() => exportEvidence(this.readClean(), period))
  }

  validatePublic(target: string): string {
    return this.locked(() => {
      const files = projectSnapshot(this.readClean(), this.objectsPath)
      checkPublicFiles(target, files)
      return digest(files.get('manifest.json')!)
    })
  }

  prepare(target: string): Snapshot {
    return this.locked(() => {
      const snapshot = this.readPruned()
      replacePublicFiles(target, projectSnapshot(snapshot, this.objectsPath))
      return snapshot
    })
  }
}
