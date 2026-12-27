#!/usr/bin/env node
// Stop for Claude Code: the cheap sensors, the tests, then the mutants.
import { requestedScope } from './behavior-sensor.mjs'
import { readHookPayload, sessionId } from './hook-io.mjs'
import { stamp } from './sensor-liveness.mjs'
import { agentTierFires } from './sensor-tier.mjs'
import { stopAnswer } from './stop-answer.mjs'
import { verdictFor } from './stop-verdict.mjs'

const DISABLED =
  'sensors: the agent tier is disabled by SENSORS=git, so the behavioral tier did not run. The commit gate repeats the behavioral tier.\n'

if (!agentTierFires()) {
  process.stderr.write(DISABLED)
  process.exit(0)
}

const payload = await readHookPayload()
const changed = requestedScope([], sessionId(payload))
const verdict = verdictFor(changed)

const answer = stopAnswer(payload, verdict)

// A Stop hook killed mid-run never reaches this line, which is how the doctor sees it.
stamp('stop')

// systemMessage is not guaranteed to render; stderr is the runtime-agnostic copy.
if (!answer.decision) process.stderr.write(`${verdict.report}\n`)

process.stdout.write(JSON.stringify(answer))
