import { parseArgs } from 'node:util'
import { parsePeriod } from '../../src/timeline/calendar'
import { SnapshotStore } from './adapters/snapshot-store'
import { GitHubRest } from './adapters/github-rest'
import { readCollectorState, saveCollectorState } from './collector-state'
import { synchronize } from './synchronize'
import { archiveQuery } from './adapters/gharchive'
import { importHistory } from './import-history'
import { backfillContext } from './context'
import { summaryLine } from './context-outcomes'

const publicData = 'docs/public/data'
const [command, ...args] = process.argv.slice(2)
try {
  const store = new SnapshotStore('timeline-data')
  if (command === 'validate') {
    parseArgs({ args, options: {} })
    const snapshot = store.validate()
    console.log(
      `Validated ${snapshot.events.length} events across ${snapshot.manifest.months.length} months.`,
    )
  } else if (command === 'validate-public') {
    const { values } = parseArgs({ args, options: { target: { type: 'string' } } })
    console.log(store.validatePublic(values.target ?? publicData))
  } else if (command === 'export') {
    const { values } = parseArgs({
      args,
      options: {
        date: { type: 'string' },
        month: { type: 'string' },
        from: { type: 'string' },
        to: { type: 'string' },
      },
    })
    const period = parsePeriod(
      new URLSearchParams(
        Object.entries(values).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      ),
      '',
    )
    console.log(JSON.stringify(store.export(period), null, 2))
  } else if (command === 'rebuild' && args.length === 0) {
    const snapshot = store.rebuild()
    store.prepare(publicData)
    console.log(
      `Rebuilt ${snapshot.events.length} events from local evidence and retained facts.`,
    )
  } else if (command === 'remove') {
    const { values } = parseArgs({ args, options: { id: { type: 'string' } } })
    if (!values.id) throw new Error('Use --id LOGICAL_EVENT_ID')
    const snapshot = store.remove(values.id)
    console.log(
      'Removal applied; active snapshot contains ' + snapshot.events.length + ' events.',
    )
  } else if (command === 'prepare' && args.length === 0) {
    const snapshot = store.prepare(publicData)
    console.log(
      `Prepared the public projection from ${snapshot.events.length} canonical events.`,
    )
  } else if (command === 'query') {
    const { values } = parseArgs({ args, options: { month: { type: 'string' } } })
    if (!values.month) throw new Error('Use --month YYYY-MM')
    console.log(archiveQuery(values.month))
  } else if (command === 'import') {
    const { values } = parseArgs({
      args,
      options: {
        file: { type: 'string' },
        source: { type: 'string' },
        month: { type: 'string' },
      },
    })
    if (!values.file || values.source !== 'gharchive')
      throw new Error('Use --file PATH --source gharchive [--month YYYY-MM]')
    const client = new GitHubRest({
      token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN,
    })
    const result = await importHistory(store, client, values.file, values.month)
    console.log(
      `Archive import: ${result.accepted} verified candidates, ${result.excluded} excluded records, ${result.snapshot.events.length} logical events.`,
    )
    if (result.failed) {
      console.error(
        'Archive import incomplete. Inspect manifest coverage and correct or retry the export.',
      )
      process.exitCode = 1
    }
  } else if (command === 'sync') {
    const { values } = parseArgs({
      args,
      options: {
        from: { type: 'string' },
        to: { type: 'string' },
        recent: { type: 'boolean' },
      },
    })
    if (
      (values.recent && (values.from || values.to)) ||
      (!values.recent && (!values.from || !values.to))
    )
      throw new Error('Use --recent or --from YYYY-MM-DD --to YYYY-MM-DD')
    const period = values.recent
      ? 'recent'
      : parsePeriod(new URLSearchParams({ from: values.from!, to: values.to! }), '')
    const state = readCollectorState()
    const client = new GitHubRest({
      token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN,
      retryAt: state.retryAt,
      publicRetryAt: state.publicRetryAt,
    })
    const result = await synchronize(store, client, period, {
      state,
      now: Date.now(),
      config: {
        enabled: process.env.TIMELINE_HISTORY_ENABLED,
        from: process.env.TIMELINE_HISTORY_FROM,
      },
    })
    saveCollectorState(result.state)
    console.log(
      `Snapshot: ${result.snapshot.events.length} events, ${result.snapshot.manifest.months.length} months.`,
    )
    console.log(
      result.context
        ? summaryLine(result.context)
        : 'Context: capture deferred to a later run.',
    )
    if (result.archiveManual)
      console.log(
        'Automatic GH Archive acquisition is unavailable. Historical Search continues; use the manual query/import procedure in OPERATIONS.md.',
      )
    if (result.configError) {
      console.error(
        result.configError +
          '. Daily progress retained; publication is blocked until the settings are corrected.',
      )
      process.exitCode = 3
    } else if (result.failed) {
      console.error(
        'Synchronization incomplete. Inspect manifest coverage; retry the affected source days.',
      )
      process.exitCode = 2
    }
  } else if (command === 'context') {
    const { values } = parseArgs({
      args,
      options: { from: { type: 'string' }, to: { type: 'string' } },
    })
    if (!values.from !== !values.to)
      throw new Error('Use [--from YYYY-MM-DD --to YYYY-MM-DD]')
    const period = values.from
      ? parsePeriod(new URLSearchParams({ from: values.from, to: values.to! }), '')
      : undefined
    const state = readCollectorState()
    const client = new GitHubRest({
      token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN,
      retryAt: state.retryAt,
      publicRetryAt: state.publicRetryAt,
    })
    const result = await backfillContext(store, client, period, Date.now())
    saveCollectorState({
      ...state,
      retryAt: client.retryAt || undefined,
      publicRetryAt: client.publicRetryAt || undefined,
    })
    console.log(summaryLine(result.summary))
    if (result.exitCode)
      console.error(
        'Context capture incomplete because of rate limits or transient failures. Run the command again to continue.',
      )
    process.exitCode = result.exitCode
  } else {
    throw new Error(
      'Expected validate, validate-public, prepare, query, import, sync, context, export, rebuild, or remove with valid arguments',
    )
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Timeline operation failed')
  process.exitCode = 1
}
