import { describe, expect, it } from 'vitest'

import {
  deadHooks,
  registeredHooks,
  scriptNamedBy,
} from '../../scripts/registered-hooks.mjs'

describe('reading the script out of a registered hook command', () => {
  it('takes the path Claude Code roots at the project directory', () => {
    expect(
      scriptNamedBy('node "$CLAUDE_PROJECT_DIR/.claude/hooks/post-edit-sensor.mjs"'),
    ).toBe('.claude/hooks/post-edit-sensor.mjs')
  })

  it('resolves a relative adapter path from the Antigravity manifest directory', () => {
    expect(scriptNamedBy('node ./hooks/post-edit-sensor.mjs', '.agents/hooks.json')).toBe(
      '.agents/hooks/post-edit-sensor.mjs',
    )
  })

  it('resolves a parent-relative script path from the Antigravity manifest directory', () => {
    expect(
      scriptNamedBy('node ../scripts/worktree-baseline.mjs', '.agents/hooks.json'),
    ).toBe('scripts/worktree-baseline.mjs')
  })

  it('says nothing about a command that names no script of ours', () => {
    expect(scriptNamedBy('echo done')).toBe(null)
  })
})

describe('the hooks this project registers', () => {
  it('names a script that exists, for every one of them', () => {
    expect(deadHooks()).toEqual([])
  })

  it('finds hooks in both Claude Code and Antigravity manifests', () => {
    const hooks = registeredHooks()
    const manifests = new Set(hooks.map((hook) => hook.manifest))
    const scripts = new Set(hooks.map((hook) => hook.script))

    expect(manifests.has('.claude/settings.json')).toBe(true)
    expect(manifests.has('.agents/hooks.json')).toBe(true)
    expect(scripts.has('scripts/stop-sensor.mjs')).toBe(true)
    expect(scripts.has('.agents/hooks/stop-sensor.mjs')).toBe(true)
  })

  it('calls a hook dead when the script it names is not there', () => {
    const planted = [
      { manifest: '.claude/settings.local.json', script: 'gone.sh', present: false },
      { manifest: '.claude/settings.json', script: 'here.mjs', present: true },
    ]

    expect(deadHooks(planted)).toEqual([planted[0]])
  })
})
