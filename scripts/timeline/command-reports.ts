import { summaryLine, type ContextSummary } from './context-outcomes'
import type { ImportResult } from './import-history'
import type { Synchronization } from './synchronize'

// What a command tells about its result. The exit code of a failure tells the
// scripts that run the command whether to stop or to try again.
export type Report = {
  output: string[]
  failure?: { exitCode: number; message: string }
}

export function importReport(result: ImportResult): Report {
  const { accepted, excluded, failed, snapshot } = result
  const imported = `Archive import: ${accepted} verified candidates, ${excluded} excluded records, `
  const output = [imported + `${snapshot.events.length} logical events.`]
  if (!failed) return { output }
  const message =
    'Archive import incomplete. Inspect manifest coverage and correct or retry the export.'
  return { output, failure: { exitCode: 1, message } }
}

function synchronizationFailure(result: Synchronization): Report['failure'] {
  const { configError, failed } = result
  if (configError) {
    const consequence =
      'Daily progress retained; publication is blocked until the settings are corrected.'
    return { exitCode: 3, message: `${configError}. ${consequence}` }
  }
  const message =
    'Synchronization incomplete. Inspect manifest coverage; retry the affected source days.'
  return failed ? { exitCode: 2, message } : undefined
}

export function synchronizationReport(result: Synchronization): Report {
  const { snapshot, context, archiveManual } = result
  const { events, manifest } = snapshot
  const output = [
    `Snapshot: ${events.length} events, ${manifest.months.length} months.`,
    context ? summaryLine(context) : 'Context: capture deferred to a later run.',
  ]
  if (archiveManual) {
    output.push(
      'Automatic GH Archive acquisition is unavailable. Historical Search continues; use the manual query/import procedure in OPERATIONS.md.',
    )
  }
  return { output, failure: synchronizationFailure(result) }
}

export function contextReport(summary: ContextSummary, exitCode: number): Report {
  const message =
    'Context capture incomplete because of rate limits or transient failures. Run the command again to continue.'
  const output = [summaryLine(summary)]
  return exitCode ? { output, failure: { exitCode, message } } : { output }
}
