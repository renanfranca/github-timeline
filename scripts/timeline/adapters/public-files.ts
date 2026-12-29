import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'

import { atomicWrite } from './stored-files'

type PublicFiles = ReadonlyMap<string, string>

export function checkPublicFiles(target: string, files: PublicFiles): void {
  const names = [...files.keys()]
  for (const entry of readdirSync(target, { recursive: true, withFileTypes: true })) {
    const name = relative(target, join(entry.parentPath, entry.name))
    const expected = entry.isDirectory()
      ? names.some((file) => file.startsWith(name + '/'))
      : entry.isFile() && files.has(name)
    if (!expected) throw new Error('Unexpected public data asset: ' + name)
  }
  for (const [name, bytes] of files) {
    if (readFileSync(join(target, name)).toString() !== bytes) {
      throw new Error('Public data differs from active snapshot: ' + name)
    }
  }
}

export function replacePublicFiles(target: string, files: PublicFiles): void {
  const staging = `${target}.${randomUUID()}.tmp`
  try {
    for (const [name, bytes] of files) atomicWrite(join(staging, name), bytes)
    rmSync(target, { recursive: true, force: true })
    renameSync(staging, target)
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}
