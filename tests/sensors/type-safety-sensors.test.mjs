import { rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { ESLint } from 'eslint'
import { afterAll, describe, expect, it } from 'vitest'

import { guideForRule } from '../../scripts/sensor-guides.mjs'

const createdFixtures = []

afterAll(() => {
  for (const file of createdFixtures) {
    rmSync(file, { force: true })
  }
})

async function rulesFiredOn(name, code, dir = 'src/timeline') {
  const fixture = path.resolve(`${dir}/__type-sensor-${name}__.ts`)
  createdFixtures.push(fixture)
  writeFileSync(fixture, code)
  const eslint = new ESLint()
  const [result] = await eslint.lintFiles([fixture])

  return result.messages.map((message) => message.ruleId)
}

describe('strict type safety and import rules guard src/timeline', () => {
  it('refuses explicit any', async () => {
    const fired = await rulesFiredOn(
      'explicit-any',
      'export function identity(value: any): any {\n  return value\n}\n',
    )

    expect(fired).toContain('@typescript-eslint/no-explicit-any')
  })

  it('refuses missing return types', async () => {
    const fired = await rulesFiredOn(
      'return-type',
      'export function doubled(value: number) {\n  return value * 2\n}\n',
    )

    expect(fired).toContain('@typescript-eslint/explicit-function-return-type')
  })

  it('refuses unsafe member access on any values', async () => {
    const fired = await rulesFiredOn(
      'unsafe-member',
      'export function readName(value: any): unknown {\n  return value.name\n}\n',
    )

    expect(fired).toContain('@typescript-eslint/no-unsafe-member-access')
  })

  it('refuses mixed return paths', async () => {
    const fired = await rulesFiredOn(
      'consistent-return',
      'export function maybe(flag: boolean): number | undefined {\n  if (flag) return 1\n  return\n}\n',
    )

    expect(fired).toContain('consistent-return')
  })

  it('refuses void expressions', async () => {
    const fired = await rulesFiredOn(
      'no-void',
      'export function ignore(value: number): undefined {\n  void value\n  return undefined\n}\n',
    )

    expect(fired).toContain('no-void')
  })

  it('refuses standalone unused expressions', async () => {
    const fired = await rulesFiredOn(
      'no-unused-expr',
      'export function noop(value: number): number {\n  value + 1\n  return value\n}\n',
    )

    expect(fired).toContain('no-unused-expressions')
  })

  it('refuses ungrouped imports', async () => {
    const fired = await rulesFiredOn(
      'import-order',
      "import { compareText } from './event-primitives'\nimport { z } from 'zod'\n\nexport const schema = z.string()\nexport const order = compareText\n",
    )

    expect(fired).toContain('import/order')
  })

  it('refuses default exports', async () => {
    const fired = await rulesFiredOn(
      'default-export',
      'export default function helper(): number {\n  return 1\n}\n',
    )

    expect(fired).toContain('import/no-default-export')
  })

  it('allows strictly typed pure domain code with grouped imports', async () => {
    const fired = await rulesFiredOn(
      'clean',
      "import { z } from 'zod'\n\nimport { compareText } from './event-primitives'\n\nexport const nameSchema = z.string()\n\nexport function order(a: string, b: string): number {\n  return compareText(a, b)\n}\n",
    )

    expect(fired).toEqual([])
  })
})

describe('strict type safety and import rules guard docs/**/*.ts', () => {
  it('refuses explicit any, void, and default exports in docs/components/timeline', async () => {
    const fired = await rulesFiredOn(
      'docs-strict',
      'export default function helper(value: any): undefined {\n  void value\n  return undefined\n}\n',
      'docs/components/timeline',
    )

    expect(fired).toContain('@typescript-eslint/no-explicit-any')
    expect(fired).toContain('no-void')
    expect(fired).toContain('import/no-default-export')
  })

  it('allows strictly typed docs helper code without default exports', async () => {
    const fired = await rulesFiredOn(
      'docs-clean',
      "import { ref, type Ref } from 'vue'\n\nexport function counter(initial: number): Ref<number> {\n  return ref(initial)\n}\n",
      'docs/components/timeline',
    )

    expect(fired).toEqual([])
  })
})

describe('strict type safety and import rules guard the converted collector modules', () => {
  it.each([
    'acquire-events',
    'acquire-search',
    'acquisition-lane',
    'acquisition',
    'action-hashes',
    'adapters/gharchive',
    'adapters/github-response',
    'adapters/github-rest',
    'adapters/github-scope',
    'adapters/snapshot-context',
    'adapters/snapshot-coverage',
    'adapters/snapshot-project',
    'adapters/snapshot-schema',
    'adapters/snapshot-storage',
    'adapters/source-capture',
    'adapters/source-json',
    'adapters/source-store',
    'adapters/stored-files',
    'commit-record',
    'day-outcomes',
    'day-progress',
    'event-candidate',
    'event-detail',
    'evidence',
    'feed-items',
    'inline-context',
    'known-events',
    'normalize-event-handlers',
    'normalize-feedback',
    'normalize-push',
    'normalize-search',
    'normalize-work-items',
    'lane-runner',
    'normalize',
    'push-comparison',
    'search-hits',
    'search-query',
    'subject-account',
    'synchronize',
    'visibility',
  ])('enforces the strict rules on scripts/timeline/%s.ts', async (name) => {
    const eslint = new ESLint()
    const { rules } = await eslint.calculateConfigForFile(
      path.resolve(`scripts/timeline/${name}.ts`),
    )

    expect(rules['@typescript-eslint/explicit-function-return-type']?.[0]).toBe(2)
    expect(rules['@typescript-eslint/no-unsafe-assignment']?.[0]).toBe(2)
    expect(rules['import/no-default-export']?.[0]).toBe(2)
  })
})

describe('vue template and script guards', () => {
  it('refuses void expressions inside vue script blocks', async () => {
    const fixture = path.resolve('docs/components/__vue-sensor-no-void__.vue')
    createdFixtures.push(fixture)
    writeFileSync(
      fixture,
      '<script setup lang="ts">\nconst task = Promise.resolve()\nvoid task\n</script>\n<template><div /></template>\n',
    )
    const eslint = new ESLint()
    const [result] = await eslint.lintFiles([fixture])

    expect(result.messages.map((message) => message.ruleId)).toContain('no-void')
  })

  it('narrows the vue/no-v-html exception to TimelineEventDetail.vue', async () => {
    const eslint = new ESLint()
    const eventConfig = await eslint.calculateConfigForFile(
      path.resolve('docs/components/TimelineEvent.vue'),
    )
    const detailConfig = await eslint.calculateConfigForFile(
      path.resolve('docs/components/TimelineEventDetail.vue'),
    )

    expect(eventConfig.rules['vue/no-v-html']?.[0]).toBe(2)
    expect(detailConfig.rules['vue/no-v-html']?.[0]).toBe(0)
  })
})

describe('type safety findings are coached for this repository', () => {
  it('maps type safety and import rules to their guides', () => {
    expect(guideForRule('@typescript-eslint/no-explicit-any').name).toBe('untyped-value')
    expect(guideForRule('@typescript-eslint/no-unsafe-member-access').name).toBe(
      'unsafe-value',
    )
    expect(guideForRule('@typescript-eslint/explicit-function-return-type').name).toBe(
      'missing-return-type',
    )
    expect(guideForRule('consistent-return').name).toBe('mixed-returns')
    expect(guideForRule('import/order').name).toBe('import-order')
    expect(guideForRule('import/no-default-export').name).toBe('default-export')
  })

  it('uses github-timeline domain examples instead of katacombs wording', () => {
    expect(guideForRule('@typescript-eslint/no-explicit-any').text).not.toContain(
      'room id',
    )
    expect(guideForRule('consistent-return').text).not.toContain('unrecognised-command')
  })
})
