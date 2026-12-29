export async function readHookPayload(stream = process.stdin) {
  let input = ''

  for await (const chunk of stream) input += chunk

  try {
    return JSON.parse(input)
  } catch {
    return {}
  }
}

export function sessionId(payload) {
  return payload.session_id ?? payload.conversationId
}

export function editedPaths(payload) {
  const input = payload.tool_input ?? {}
  const args = payload.toolCall?.args ?? {}

  return [input.file_path, input.notebook_path, args.Path, args.TargetFile].filter(
    Boolean,
  )
}
