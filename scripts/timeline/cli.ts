import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { parsePeriod } from '../../src/timeline/calendar'
import { SnapshotStore } from './adapters/snapshot-store'
import { GitHubRest } from './adapters/github-rest'
import { migrateCollectorState, readCollectorState, saveCollectorState } from './collector-state'
import { synchronize } from './synchronize'
import { archiveQuery } from './adapters/gharchive'
import { importHistory } from './import-history'
import { readReleaseEvidence, recordPublication, validateRelease } from './release'

const [command, ...args] = process.argv.slice(2)
try {
  const store = new SnapshotStore()
  if (command === 'migrate' && args.length === 0) {
    const snapshot = store.migrate()
    migrateCollectorState()
    console.log('Migrated ' + snapshot.events.length + ' events.')
  } else if (command === 'validate') {
    const { values } = parseArgs({ args, options: { release: { type: 'boolean' } } })
    const snapshot = store.validate()
    if (values.release) {
      validateRelease(snapshot, readReleaseEvidence(store.root))
      console.log('Validated first-publication evidence.')
    }
    console.log(`Validated ${snapshot.events.length} events across ${snapshot.manifest.months.length} months.`)
  } else if (command === 'validate-public') {
    const { values } = parseArgs({ args, options: { target: { type: 'string' } } })
    console.log(store.validatePublic(values.target))
  } else if (command === 'record-publication') {
    const { values } = parseArgs({ args, options: {
      'run-id': { type: 'string' }, commit: { type: 'string' }, 'manifest-digest': { type: 'string' },
      at: { type: 'string' }, url: { type: 'string' },
    } })
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    if (values.commit !== commit) throw new Error('Publication receipt commit must match the checked-out deployed snapshot')
    recordPublication(store, {
      runId: Number(values['run-id']), commit: values.commit, manifestDigest: values['manifest-digest'], at: values.at, url: values.url,
    })
    console.log('Validated publication receipt.')
  } else if (command === 'remove') {
    const { values } = parseArgs({ args, options: { id: { type: 'string' } } })
    if (!values.id) throw new Error('Use --id LOGICAL_EVENT_ID')
    const snapshot = store.remove(values.id)
    console.log('Removal applied; active snapshot contains ' + snapshot.events.length + ' events.')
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
    if (values.recent && (values.from || values.to) || !values.recent && (!values.from || !values.to)) throw new Error('Use --recent or --from YYYY-MM-DD --to YYYY-MM-DD')
    const period = values.recent ? 'recent' : parsePeriod(new URLSearchParams({ from: values.from!, to: values.to! }), '')
    const state = readCollectorState()
    const client = new GitHubRest({ token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN, retryAt: state.retryAt })
    const result = await synchronize(store, client, period, state)
    saveCollectorState(result.state)
    console.log(`Snapshot: ${result.snapshot.events.length} events, ${result.snapshot.manifest.months.length} months.`)
    if (result.failed) {
      console.error('Synchronization incomplete. Inspect manifest coverage; retry the affected source windows.')
      process.exitCode = 1
    }
  } else {
    throw new Error('Expected migrate, validate, validate-public, prepare, query, import, sync, remove, or record-publication with valid arguments')
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Timeline operation failed')
  process.exitCode = 1
}
