import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const projectRoot = path.resolve(import.meta.dirname, '..')

// The local manifest is gitignored, so a worktree can register hooks whose scripts it lacks.
const MANIFESTS = [
  '.claude/settings.json',
  '.claude/settings.local.json',
  '.agents/hooks.json',
]

const ROOTED = /\$CLAUDE_PROJECT_DIR\/([^"'\s]+)/
const RELATIVE = /(?:^|\s)["']?(\.\.?\/[^"'\s]+)["']?/

function commandsIn(node) {
  if (Array.isArray(node)) return node.flatMap(commandsIn)
  if (node === null || typeof node !== 'object') return []

  const own = typeof node.command === 'string' ? [node.command] : []

  return [...own, ...Object.values(node).flatMap(commandsIn)]
}

function readManifest(manifest) {
  try {
    return JSON.parse(readFileSync(path.join(projectRoot, manifest), 'utf8'))
  } catch {
    return null
  }
}

function resolveRelative(relative, manifest) {
  const base = path.dirname(path.join(projectRoot, manifest))
  const resolved = path.resolve(base, relative)

  return path.relative(projectRoot, resolved).split(path.sep).join('/')
}

function capture(command, pattern) {
  return command.match(pattern)?.[1]
}

export function scriptNamedBy(command, manifest = '.claude/settings.json') {
  const rooted = capture(command, ROOTED)

  if (rooted) return rooted

  const relative = capture(command, RELATIVE)

  return relative ? resolveRelative(relative, manifest) : null
}

function hooksIn(manifest) {
  const parsed = readManifest(manifest)

  return parsed === null
    ? []
    : commandsIn(parsed)
        .map((command) => ({ manifest, script: scriptNamedBy(command, manifest) }))
        .filter((hook) => hook.script !== null)
        .map((hook) => ({
          ...hook,
          present: existsSync(path.join(projectRoot, hook.script)),
        }))
}

export function registeredHooks() {
  return MANIFESTS.flatMap(hooksIn)
}

export function deadHooks(hooks = registeredHooks()) {
  return hooks.filter((hook) => !hook.present)
}
