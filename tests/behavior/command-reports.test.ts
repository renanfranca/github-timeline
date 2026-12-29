import { expect, it } from 'vitest'

import type { Snapshot } from '../../scripts/timeline/adapters/snapshot-store'
import {
  contextReport,
  importReport,
  synchronizationReport,
} from '../../scripts/timeline/command-reports'
import { emptyCollector } from '../../scripts/timeline/adapters/snapshot-schema'
import { emptyManifest } from '../../src/timeline/dataset'
import { opening } from '../fixtures/activity'

const month = {
  month: '2026-11',
  filename: '2026/2026-11.json',
  digest: 'a'.repeat(64),
  count: 1,
  coverage: [],
}
const snapshot: Snapshot = {
  manifest: {
    ...emptyManifest,
    storageVersion: 5,
    months: [month],
    collector: emptyCollector,
    sourceIndexes: {},
    analysisExclusions: [],
  } as Snapshot['manifest'],
  events: [opening(), opening()],
  sources: [],
}
const summary = {
  captured: 1,
  unavailable: 2,
  notAuthored: 3,
  pending: 4,
  repositories: { refreshed: 5, unavailable: 6, pending: 7 },
}
const contextLine =
  'Context: 1 captured, 2 unavailable, 3 not authored by the subject, 4 pending; repositories: 5 refreshed, 6 unavailable, 7 pending.'
const synchronized = {
  snapshot,
  failed: false,
  configError: undefined,
  context: summary,
  archiveManual: false,
  state: {},
}

it('tells what an import accepted, and how to go on after a failure', () => {
  const result = { snapshot, failed: false, excluded: 3, accepted: 1 }
  const output = [
    'Archive import: 1 verified candidates, 3 excluded records, 2 logical events.',
  ]

  expect(importReport(result)).toEqual({ output })
  expect(importReport({ ...result, failed: true })).toEqual({
    output,
    failure: {
      exitCode: 1,
      message:
        'Archive import incomplete. Inspect manifest coverage and correct or retry the export.',
    },
  })
})

it('tells the size of the snapshot and the context of a synchronization', () => {
  const size = 'Snapshot: 2 events, 1 months.'

  expect(synchronizationReport(synchronized)).toEqual({ output: [size, contextLine] })
  expect(
    synchronizationReport({ ...synchronized, context: undefined, archiveManual: true }),
  ).toEqual({
    output: [
      size,
      'Context: capture deferred to a later run.',
      'Automatic GH Archive acquisition is unavailable. Historical Search continues; use the manual query/import procedure in OPERATIONS.md.',
    ],
  })
})

it('separates a synchronization to retry from settings to correct', () => {
  const failed = { ...synchronized, failed: true }

  expect(synchronizationReport(failed).failure).toEqual({
    exitCode: 2,
    message:
      'Synchronization incomplete. Inspect manifest coverage; retry the affected source days.',
  })
  expect(
    synchronizationReport({ ...failed, configError: 'Wrong setting' }).failure,
  ).toEqual({
    exitCode: 3,
    message:
      'Wrong setting. Daily progress retained; publication is blocked until the settings are corrected.',
  })
})

it('asks to repeat an incomplete context capture', () => {
  expect(contextReport(summary, 0)).toEqual({ output: [contextLine] })
  expect(contextReport(summary, 2)).toEqual({
    output: [contextLine],
    failure: {
      exitCode: 2,
      message:
        'Context capture incomplete because of rate limits or transient failures. Run the command again to continue.',
    },
  })
})
