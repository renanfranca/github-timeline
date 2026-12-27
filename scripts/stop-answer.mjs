import { designDue } from './design-due.mjs'
import { sessionId } from './hook-io.mjs'
import { shouldPushBack } from './stop-continuation.mjs'
import { stopResponse } from './stop-response.mjs'

function joined(parts) {
  return parts.filter(Boolean).join('\n\n')
}

function withDesign(answer, payload, changed, verdict) {
  const design = designDue(payload, changed, verdict.passed, new Date().toISOString())

  if (design.fires) {
    return { decision: 'block', reason: joined([design.reason, verdict.report.trim()]) }
  }

  const said = joined([answer.systemMessage, design.note])

  return said ? { ...answer, systemMessage: said } : answer
}

export function stopAnswer(payload, changed, verdict) {
  const pushBack =
    !verdict.passed &&
    !payload.stop_hook_active &&
    !payload.continuationActive &&
    shouldPushBack(sessionId(payload), verdict.findings)
  const answer = stopResponse(verdict, pushBack)

  if (answer.decision) return answer

  return withDesign(answer, payload, changed, verdict)
}

// Antigravity parses Stop stdout with strict protojson: only decision and reason are valid.
export function toAntigravityDecision(answer) {
  if (answer.decision === 'block') {
    return { decision: 'continue', reason: answer.reason }
  }

  return { decision: 'allow' }
}

export function antigravityStopAnswer(payload, changed, verdict) {
  return toAntigravityDecision(stopAnswer(payload, changed, verdict))
}
