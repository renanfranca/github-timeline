import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'

export function digest(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

function flush(path: string, sync: (descriptor: number) => void): void {
  const descriptor = openSync(path, 'r')
  try {
    sync(descriptor)
  } finally {
    closeSync(descriptor)
  }
}

// The contents reach the disk before the name does, so a crash never leaves a
// complete name over incomplete contents.
export function atomicWrite(file: string, contents: string, sync = fsyncSync): void {
  const directory = dirname(file)
  mkdirSync(directory, { recursive: true })
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporary, contents)
    flush(temporary, sync)
    renameSync(temporary, file)
    flush(directory, sync)
  } finally {
    rmSync(temporary, { force: true })
  }
}
