import path from 'node:path'

const LAUNCHER = path.join(import.meta.dirname, 'cpu-share.sh')

export function enterOwnCpuGroup() {
  if (process.env.CPU_SHARE_GROUP) return

  process.execve(
    LAUNCHER,
    [LAUNCHER, process.execPath, ...process.execArgv, ...process.argv.slice(1)],
    process.env,
  )
}
