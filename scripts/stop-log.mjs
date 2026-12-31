import { appendFileSync, mkdirSync } from 'node:fs'

import { ledgerFile, ledgerRoot } from './ledger-path.mjs'

export function stopLogPath(session) {
  return ledgerFile(session, '.stop.log')
}

export function elapsedSeconds(startedAt) {
  return ((performance.now() - startedAt) / 1000).toFixed(1)
}

export function appendStopLog(session, header, detail) {
  const entry = `${new Date().toISOString()} ${header}\n${(detail ?? '').trim()}\n\n`

  try {
    mkdirSync(ledgerRoot, { recursive: true })
    appendFileSync(stopLogPath(session), entry)
  } catch {
    // A log that cannot be written must not take the agent's turn down with it.
  }
}
