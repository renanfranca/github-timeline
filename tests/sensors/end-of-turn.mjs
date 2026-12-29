import { rmSync } from 'node:fs'

import { requestPath } from '../../scripts/design-request.mjs'
import { reportPath } from '../../scripts/design-store.mjs'
import { ledgerFile } from '../../scripts/ledger-path.mjs'
import { stopAnswer } from '../../scripts/stop-answer.mjs'

export const session = 'design-stop-probe'

export const changed = ['scripts/design-gate.mjs']

export const behaviorPassed = {
  passed: true,
  outcome: 'pass',
  findings: [],
  report: 'SENSOR behavior: PASS (0 findings)\n  1 file · 4 mutants · 4 killed\n',
}

// The Stop answer of a turn that passed the cheap and the behavioral tiers.
export function endOfTurn(payload = {}) {
  return stopAnswer({ session_id: session, ...payload }, changed, behaviorPassed)
}

// Removes every review and report the turn left behind.
export function forget() {
  rmSync(requestPath, { force: true })
  rmSync(ledgerFile(session, '.design.json'), { force: true })
  rmSync(ledgerFile(session, '.behavior.json'), { force: true })
  rmSync(reportPath(session), { force: true })
}
