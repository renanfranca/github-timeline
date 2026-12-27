import { sessionId } from './hook-io.mjs'
import { shouldPushBack } from './stop-continuation.mjs'
import { stopResponse } from './stop-response.mjs'

export function stopAnswer(payload, verdict) {
  const pushBack =
    !verdict.passed &&
    !payload.stop_hook_active &&
    !payload.continuationActive &&
    shouldPushBack(sessionId(payload), verdict.findings)

  return stopResponse(verdict, pushBack)
}

// Antigravity parses Stop stdout with strict protojson: only decision and reason are valid.
export function antigravityStopAnswer(payload, verdict) {
  const answer = stopAnswer(payload, verdict)

  if (answer.decision === 'block') {
    return { decision: 'continue', reason: answer.reason }
  }

  return { decision: 'allow' }
}
