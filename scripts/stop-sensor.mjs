#!/usr/bin/env node
// Stop for Claude Code: the cheap sensors, the tests, the mutants, then the design gate.
import { requestedScope } from './behavior-sensor.mjs'
import { enterOwnCpuGroup } from './cpu-group.mjs'
import { readHookPayload, sessionId } from './hook-io.mjs'
import { stamp } from './sensor-liveness.mjs'
import { agentTierFires } from './sensor-tier.mjs'
import { stopAnswer } from './stop-answer.mjs'
import { appendStopLog, elapsedSeconds } from './stop-log.mjs'
import { verdictFor } from './stop-verdict.mjs'

const DISABLED = [
  'sensors: the agent tier is disabled by SENSORS=git, so the behavioral tier did not run',
  'and no design review was asked for. The commit gate repeats the behavioral tier;',
  'nothing repeats the design tier, so this session has none.\n',
].join(' ')

if (!agentTierFires()) {
  process.stderr.write(DISABLED)
  process.exit(0)
}

enterOwnCpuGroup()

const startedAt = performance.now()
const payload = await readHookPayload()
const id = sessionId(payload)
const changed = requestedScope([], id)
const verdict = verdictFor(changed)
const answer = stopAnswer(payload, changed, verdict)
const header = [
  'runtime=claude',
  `stopHookActive=${Boolean(payload.stop_hook_active)}`,
  `answer=${answer.decision ?? 'allow'}`,
  `took=${elapsedSeconds(startedAt)}s`,
].join(' ')

appendStopLog(id, header, answer.reason ?? answer.systemMessage ?? verdict.report)

// A Stop hook killed mid-run never reaches this line, which is how the doctor sees it.
stamp('stop')

// systemMessage is not guaranteed to render; stderr is the runtime-agnostic copy.
if (!answer.decision) process.stderr.write(`${answer.systemMessage ?? verdict.report}\n`)

process.stdout.write(JSON.stringify(answer))
