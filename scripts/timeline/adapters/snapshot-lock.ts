import { spawnSync } from 'node:child_process'
import { closeSync, mkdirSync, openSync } from 'node:fs'
import { join } from 'node:path'

// The child acquires an OS lock on the inherited open file description.
// The parent holds it until closing the descriptor, including on process death.
export function withLock<T>(root: string, operation: () => T): T {
  mkdirSync(root, { recursive: true })
  const descriptor = openSync(join(root, '.lock'), 'a')
  try {
    const { status } = spawnSync('flock', ['-x', '-w', '15', '3'], {
      stdio: ['ignore', 'pipe', 'pipe', descriptor],
    })
    if (status !== 0) {
      throw new Error(
        'Cannot acquire snapshot lock; retry when the writer exits (util-linux flock required)',
      )
    }
    return operation()
  } finally {
    closeSync(descriptor)
  }
}
