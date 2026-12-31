#!/usr/bin/env node
// Stop for Antigravity: only run expensive checks on normal NO_TOOL_CALL completion.
import { requestedScope } from '../../scripts/behavior-sensor.mjs'
import { enterOwnCpuGroup } from '../../scripts/cpu-group.mjs'
import { readHookPayload, sessionId } from '../../scripts/hook-io.mjs'
import { stamp } from '../../scripts/sensor-liveness.mjs'
import { agentTierFires } from '../../scripts/sensor-tier.mjs'
import { stopAnswer, toAntigravityDecision } from '../../scripts/stop-answer.mjs'
import { appendStopLog, elapsedSeconds } from '../../scripts/stop-log.mjs'
import { verdictFor } from '../../scripts/stop-verdict.mjs'

const DISABLED = [
  'sensors: the agent tier is disabled by SENSORS=git, so the behavioral tier did not run',
  'and no design review was asked for. The commit gate repeats the behavioral tier;',
  'nothing repeats the design tier, so this session has none.\n',
].join(' ')

function emit(result) {
  process.stdout.write(`${JSON.stringify(result)}\n`)
}

function shouldSkip(payload) {
  const abnormal = Boolean(
    payload.terminationReason && payload.terminationReason !== 'NO_TOOL_CALL',
  )

  return abnormal || payload.fullyIdle === false
}

if (!agentTierFires()) {
  process.stderr.write(DISABLED)
  emit({ decision: 'allow' })
  process.exit(0)
}

enterOwnCpuGroup()

const startedAt = performance.now()
const payload = await readHookPayload()

if (shouldSkip(payload)) {
  emit({ decision: 'allow' })
  process.exit(0)
}

const id = sessionId(payload)
const changed = requestedScope([], id)
const verdict = verdictFor(changed)
const raw = stopAnswer(payload, changed, verdict)
const answer = toAntigravityDecision(raw)
const header = [
  'runtime=antigravity',
  `terminationReason=${payload.terminationReason ?? 'none'}`,
  `fullyIdle=${payload.fullyIdle ?? 'unknown'}`,
  `continuationActive=${Boolean(payload.continuationActive)}`,
  `answer=${answer.decision}`,
  `took=${elapsedSeconds(startedAt)}s`,
].join(' ')

appendStopLog(id, header, raw.reason ?? raw.systemMessage ?? verdict.report)

// A Stop hook killed mid-run never reaches this line, which is how the doctor sees it.
stamp('stop')

if (answer.decision !== 'continue') {
  process.stderr.write(`${raw.systemMessage ?? verdict.report}\n`)
}

emit(answer)
