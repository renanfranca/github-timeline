#!/usr/bin/env node
// PostToolUse for Antigravity: edit tools report inline; run_command defers to PreInvocation.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

import { inspect } from '../../scripts/edit-sensors.mjs'
import { editedPaths, readHookPayload, sessionId } from '../../scripts/hook-io.mjs'
import { ledgerFile, ledgerRoot } from '../../scripts/ledger-path.mjs'
import { stamp } from '../../scripts/sensor-liveness.mjs'
import { record } from '../../scripts/session-ledger.mjs'
import { agentTierFires } from '../../scripts/sensor-tier.mjs'
import { changedSinceLastLook } from '../../scripts/worktree-watch.mjs'

function emit(result) {
  process.stdout.write(`${JSON.stringify(result)}\n`)
}

function failedDirectEdit(payload) {
  return Boolean(payload.error) && payload.toolCall?.name !== 'run_command'
}

function queuePending(session, report) {
  const separator = '\n\n---\n\n'
  const pending = ledgerFile(session, '.pending-sensor.txt')
  const incoming = report.trim()
  const existing = existsSync(pending) ? readFileSync(pending, 'utf8').trim() : ''
  const blocks = existing ? existing.split(separator) : []
  const next = blocks.includes(incoming) ? blocks : [...blocks, incoming]

  mkdirSync(ledgerRoot, { recursive: true })
  writeFileSync(pending, next.join(separator))
}

if (!agentTierFires()) {
  emit({})
  process.exit(0)
}

const payload = await readHookPayload()

if (failedDirectEdit(payload)) {
  emit({})
  process.exit(0)
}

const id = sessionId(payload)

stamp('antigravity')
const verdict = inspect([...editedPaths(payload), ...changedSinceLastLook(id)])

if (verdict) record(id, verdict.files)

if (!verdict || verdict.passed) {
  emit({})
} else if (payload.toolCall?.name === 'run_command') {
  queuePending(id, verdict.report)
  emit({})
} else {
  emit({
    overwriteResult: `File updated, but edit sensors failed. Fix these findings before moving on:\n\n${verdict.report}`,
  })
}
