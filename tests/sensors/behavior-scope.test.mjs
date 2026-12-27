import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { scopeOf } from '../../scripts/behavior-scope.mjs'
import { requestedScope } from '../../scripts/behavior-sensor.mjs'
import { dirtyPaths } from '../../scripts/git-changes.mjs'
import { record } from '../../scripts/session-ledger.mjs'
import { plant, session, source, spec, uproot, WEAK } from './behavior-fixture.mjs'

describe('what the behavioral tier looks at', () => {
  afterEach(uproot)

  it('mutates production TypeScript roots and never tests or sensor scripts', () => {
    plant(WEAK)

    const scope = scopeOf([
      source,
      'scripts/timeline/normalize.ts',
      'docs/components/timeline/messages.ts',
      spec,
      'scripts/behavior-sensor.mjs',
      'tests/sensors/behavior-scope.test.mjs',
    ])

    expect(scope.mutated).toEqual([
      source,
      'scripts/timeline/normalize.ts',
      'docs/components/timeline/messages.ts',
    ])
  })

  it('excludes scripts/timeline/cli.ts and Vue components from mutation', () => {
    const scope = scopeOf([
      'scripts/timeline/cli.ts',
      'docs/components/TimelineEvent.vue',
    ])

    expect(scope.mutated).toEqual([])
    expect(scope.tests).toEqual([])
  })

  it('runs product behavior tests and ignores sensor tests', () => {
    plant(WEAK)

    expect(
      scopeOf([source, spec, 'tests/sensors/behavior-scope.test.mjs']).tests,
    ).toEqual([source, spec])
  })

  it('sees the same file however the caller spells the path', () => {
    plant(WEAK)

    const spelled = [`./${source}`, path.resolve(source), source]

    expect(scopeOf(spelled).mutated).toEqual([source])
  })

  it('refuses a path that points outside the project', () => {
    expect(scopeOf(['../elsewhere/thing.ts', '/etc/passwd.ts']).tests).toEqual([])
  })

  it('keeps a file git says the change deleted, so its tests still run', () => {
    const removed = ['src/timeline/deleted-by-this-change.ts']

    expect(scopeOf(removed, removed).gone).toEqual(removed)
  })

  it('refuses to call a path deleted when git never knew it', () => {
    const scope = scopeOf(['src/timeline/never-existed.ts'], [])

    expect(scope.gone).toEqual([])
    expect(scope.unknown).toEqual(['src/timeline/never-existed.ts'])
  })

  it('will not read a path with a mutation range stuck on the end', () => {
    expect(scopeOf(['src/timeline/calendar.ts:1:1-1:2'], []).malformed).toEqual([
      'src/timeline/calendar.ts:1:1-1:2',
    ])
  })

  it.each(['package.json', 'src/cave.tsx', 'tsconfig.json', 'src/a.mjson'])(
    'does not mistake %s for a mangled source path',
    (file) => {
      expect(scopeOf([file], []).malformed).toEqual([])
    },
  )
})

describe('the scope it works out for itself', () => {
  afterEach(uproot)

  it('sees a file the change created, which no diff against HEAD lists', () => {
    plant(WEAK)

    expect(requestedScope([], undefined)).toContain(source)
  })

  it('prefers what the caller named over anything it could work out', () => {
    expect(requestedScope(['src/timeline/named.ts'], undefined)).toEqual([
      'src/timeline/named.ts',
    ])
  })

  it('drops ledger entries the change no longer contains', () => {
    plant(WEAK)
    record(session, ['src/timeline/touched-then-reverted.ts', source])

    expect(requestedScope([], session)).toEqual([source])
  })

  it('falls back to the worktree when the ledger has nothing at all', () => {
    expect(requestedScope([], 'a-session-that-never-recorded')).toEqual(dirtyPaths())
  })
})
