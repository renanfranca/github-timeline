#!/usr/bin/env node
// Stop for Antigravity: only run expensive checks on normal NO_TOOL_CALL completion.
import { requestedScope } from '../../scripts/behavior-sensor.mjs'
import { enterOwnCpuGroup } from '../../scripts/cpu-group.mjs'
import { readHookPayload, sessionId } from '../../scripts/hook-io.mjs'
import { stamp } from '../../scripts/sensor-liveness.mjs'
import { agentTierFires } from '../../scripts/sensor-tier.mjs'
import { stopAnswer, toAntigravityDecision } from '../../scripts/stop-answer.mjs'
import { verdictFor } from '../../scripts/stop-verdict.mjs'

const DISABLED = [
  'sensors: the agent tier is disabled by SENSORS=git, so the behavioral tier did not run',
  'and no design review was asked for. The commit gate repeats the behavioral tier;',
  'nothing repeats the design tier, so this session has none.\n',
].join(' ')

function emit(result) {
  process.stdout.write(`${JSON.stringify(result)}\n`)
}

if (!agentTierFires()) {
  process.stderr.write(DISABLED)
  emit({ decision: 'allow' })
  process.exit(0)
}

enterOwnCpuGroup()

const payload = await readHookPayload()

if (payload.terminationReason && payload.terminationReason !== 'NO_TOOL_CALL') {
  emit({ decision: 'allow' })
  process.exit(0)
}

const changed = requestedScope([], sessionId(payload))
const verdict = verdictFor(changed)
const raw = stopAnswer(payload, changed, verdict)
const answer = toAntigravityDecision(raw)

// A Stop hook killed mid-run never reaches this line, which is how the doctor sees it.
stamp('stop')

if (answer.decision !== 'continue') {
  process.stderr.write(`${raw.systemMessage ?? verdict.report}\n`)
}

emit(answer)
