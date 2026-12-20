import { parseArgs } from 'node:util'
import { parsePeriod, civilDate, localDate } from '../../src/timeline/calendar'
import { SnapshotStore } from './adapters/snapshot-store'
import { GitHubRest } from './adapters/github-rest'
import { readCollectorState, saveCollectorState } from './collector-state'
import { synchronize } from './synchronize'
import { archiveQuery } from './adapters/gharchive'
import { importHistory } from './import-history'
import { readReleaseEvidence, validateRelease } from './release'

const [command, ...args] = process.argv.slice(2)
try {
  const store = new SnapshotStore()
  if (command === 'validate') {
    const { values } = parseArgs({ args, options: { release: { type: 'boolean' } } })
    const snapshot = store.validate()
    if (values.release) {
      validateRelease(snapshot, readReleaseEvidence(store.root))
      console.log('Validated first-publication evidence.')
    }
    console.log(`Validated ${snapshot.events.length} events across ${snapshot.manifest.months.length} months.`)
  } else if (command === 'prepare' && args.length === 0) {
    const snapshot = store.prepare()
    console.log(`Prepared ${snapshot.events.length} events.`)
  } else if (command === 'query') {
    const { values } = parseArgs({ args, options: { month: { type: 'string' } } })
    if (!values.month) throw new Error('Use --month YYYY-MM')
    console.log(archiveQuery(values.month))
  } else if (command === 'import') {
    const { values } = parseArgs({ args, options: { file: { type: 'string' }, source: { type: 'string' }, month: { type: 'string' } } })
    if (!values.file || values.source !== 'gharchive') throw new Error('Use --file PATH --source gharchive [--month YYYY-MM]')
    const client = new GitHubRest({ token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN })
    const result = await importHistory(store, client, values.file, values.month)
    console.log(`Archive import: ${result.accepted} verified candidates, ${result.excluded} excluded records, ${result.snapshot.events.length} logical events.`)
    if (result.failed) {
      console.error('Archive import incomplete. Inspect manifest coverage and correct or retry the export.')
      process.exitCode = 1
    }
  } else if (command === 'sync') {
    const { values } = parseArgs({ args, options: { from: { type: 'string' }, to: { type: 'string' }, recent: { type: 'boolean' } } })
    const today = localDate(new Date().toISOString())
    if (values.recent && (values.from || values.to) || !values.recent && (!values.from || !values.to)) throw new Error('Use --recent or --from YYYY-MM-DD --to YYYY-MM-DD')
    const from = values.recent ? civilDate(today).subtract({ days: 29 }).toString() : values.from!
    const to = values.recent ? today : values.to!
    const period = parsePeriod(new URLSearchParams({ from, to }), '')
    const state = readCollectorState()
    const client = new GitHubRest({ token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN, retryAt: state.retryAt })
    const result = await synchronize(store, client, period, state)
    saveCollectorState(result.state)
    console.log(`Snapshot: ${result.snapshot.events.length} events, ${result.snapshot.manifest.months.length} months; confirmed removals: ${result.privacyRemoved}.`)
    if (result.failed) {
      console.error('Synchronization incomplete. Inspect manifest coverage; retry the affected source windows.')
      process.exitCode = result.privacyRemoved ? 2 : 1
    }
  } else {
    throw new Error('Expected validate, prepare, query, import, or sync with valid arguments')
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Timeline operation failed')
  process.exitCode = 1
}
