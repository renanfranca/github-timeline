import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const tsx = join(process.cwd(), 'node_modules/tsx/dist/cli.mjs')
const cli = join(process.cwd(), 'scripts/timeline/cli.ts')

// Runs the real command line of the project inside the given folder.
export const timelineCommand =
  (cwd: string, env: Record<string, string> = {}) =>
  (...args: string[]) =>
    execute(process.execPath, [tsx, cli, ...args], {
      cwd,
      env: { ...process.env, ...env },
    })
