import { readFileSync } from 'node:fs'
import path from 'node:path'

import { TEST_BUDGET } from './behavior-sensor.mjs'
import { MUTATION_BUDGET } from './mutation-run.mjs'

const projectRoot = path.resolve(import.meta.dirname, '..')

// The Stop tier spends these one after another, so the hook must outlast their sum.
export const STOP_BUDGET = TEST_BUDGET + MUTATION_BUDGET

const MANIFESTS = [
  {
    manifest: '.claude/settings.json',
    read: (parsed) => parsed.hooks.Stop[0].hooks[0].timeout,
  },
  {
    manifest: '.agents/hooks.json',
    read: (parsed) =>
      Object.values(parsed)
        .flatMap((entry) => entry?.Stop ?? [])
        .map((hook) => hook.timeout)[0],
  },
]

export function stopTimeouts() {
  return MANIFESTS.map(({ manifest, read }) => {
    const parsed = JSON.parse(readFileSync(path.join(projectRoot, manifest), 'utf8'))

    return { manifest, seconds: read(parsed) }
  })
}

export function tooTightToReport(timeouts = stopTimeouts()) {
  return timeouts.filter(({ seconds }) => seconds * 1000 <= STOP_BUDGET)
}
