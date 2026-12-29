import { parseArgs } from 'node:util'

import { parsePeriod, type Period } from '../../src/timeline/calendar'

import { archiveQuery } from './adapters/gharchive'
import { GitHubRest } from './adapters/github-rest'
import { SnapshotStore } from './adapters/snapshot-store'
import { readCollectorState, saveCollectorState } from './collector-state'
import {
  contextReport,
  importReport,
  synchronizationReport,
  type Report,
} from './command-reports'
import { backfillContext } from './context'
import type { DayRange } from './day-progress'
import { importHistory } from './import-history'
import { synchronize, type CollectorState } from './synchronize'

type Command = (args: string[]) => void | Promise<void>
type Values<Name extends string> = Partial<Record<Name, string>>

const publicData = 'docs/public/data'
const stateFile = '.timeline-state/state.json'
const store = new SnapshotStore('timeline-data')

function textOptions<Name extends string>(args: string[], names: Name[]): Values<Name> {
  const text = { type: 'string' } as const
  const options = Object.fromEntries(names.map((name) => [name, text]))
  return parseArgs({ args, options }).values as Values<Name>
}

function periodOf(values: Values<'date' | 'month' | 'from' | 'to'>): Period {
  return parsePeriod(new URLSearchParams(values), '')
}

function clientWith({ retryAt, publicRetryAt }: CollectorState = {}): GitHubRest {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
  return new GitHubRest({ token, retryAt, publicRetryAt })
}

function tell({ output, failure }: Report): void {
  output.forEach((line) => console.log(line))
  if (!failure) return
  console.error(failure.message)
  process.exitCode = failure.exitCode
}

function validate(args: string[]): void {
  textOptions(args, [])
  const { events, manifest } = store.validate()
  console.log(
    `Validated ${events.length} events across ${manifest.months.length} months.`,
  )
}

function rebuild(): void {
  const { events } = store.rebuild()
  store.prepare(publicData)
  console.log(`Rebuilt ${events.length} events from local evidence and retained facts.`)
}

function remove(args: string[]): void {
  const { id } = textOptions(args, ['id'])
  if (!id) throw new Error('Use --id LOGICAL_EVENT_ID')
  const { events } = store.remove(id)
  console.log(`Removal applied; active snapshot contains ${events.length} events.`)
}

function prepare(): void {
  const { events } = store.prepare(publicData)
  console.log(`Prepared the public projection from ${events.length} canonical events.`)
}

function query(args: string[]): void {
  const { month } = textOptions(args, ['month'])
  if (!month) throw new Error('Use --month YYYY-MM')
  console.log(archiveQuery(month))
}

async function importArchive(args: string[]): Promise<void> {
  const { file, source, month } = textOptions(args, ['file', 'source', 'month'])
  if (!file || source !== 'gharchive') {
    throw new Error('Use --file PATH --source gharchive [--month YYYY-MM]')
  }
  tell(importReport(await importHistory(store, clientWith(), file, month)))
}

function rangePeriod({ from, to }: Partial<DayRange>, usage: string): Period | undefined {
  if (from && to) return periodOf({ from, to })
  if (from || to) throw new Error(usage)
  return undefined
}

function synchronizationPeriod(args: string[]): Period | 'recent' {
  const usage = 'Use --recent or --from YYYY-MM-DD --to YYYY-MM-DD'
  const text = { type: 'string' } as const
  const options = { from: text, to: text, recent: { type: 'boolean' } } as const
  const { from, to, recent } = parseArgs({ args, options }).values
  if (recent) {
    if (from || to) throw new Error(usage)
    return 'recent'
  }
  const period = rangePeriod({ from, to }, usage)
  if (!period) throw new Error(usage)
  return period
}

async function sync(args: string[]): Promise<void> {
  const period = synchronizationPeriod(args)
  const state = readCollectorState(stateFile)
  const { TIMELINE_HISTORY_ENABLED: enabled, TIMELINE_HISTORY_FROM: from } = process.env
  const options = { state, now: Date.now(), config: { enabled, from } }
  const result = await synchronize(store, clientWith(state), period, options)
  saveCollectorState(stateFile, result.state)
  tell(synchronizationReport(result))
}

async function context(args: string[]): Promise<void> {
  const usage = 'Use [--from YYYY-MM-DD --to YYYY-MM-DD]'
  const period = rangePeriod(textOptions(args, ['from', 'to']), usage)
  const state = readCollectorState(stateFile)
  const client = clientWith(state)
  const { summary, exitCode } = await backfillContext(store, client, period, Date.now())
  const retryAt = client.retryAt || undefined
  const publicRetryAt = client.publicRetryAt || undefined
  saveCollectorState(stateFile, { ...state, retryAt, publicRetryAt })
  tell(contextReport(summary, exitCode))
}

function validatePublic(args: string[]): void {
  const { target = publicData } = textOptions(args, ['target'])
  console.log(store.validatePublic(target))
}

function exportPeriod(args: string[]): void {
  const period = periodOf(textOptions(args, ['date', 'month', 'from', 'to']))
  console.log(JSON.stringify(store.export(period), null, 2))
}

const commands = new Map<string, Command>([
  ['validate', validate],
  ['validate-public', validatePublic],
  ['query', query],
  ['import', importArchive],
  ['sync', sync],
  ['context', context],
  ['export', exportPeriod],
  ['remove', remove],
])
const commandsWithoutOptions = new Map<string, Command>([
  ['prepare', prepare],
  ['rebuild', rebuild],
])

const [name = '', ...args] = process.argv.slice(2)
try {
  const plain = args.length ? undefined : commandsWithoutOptions.get(name)
  const command = commands.get(name) ?? plain
  if (!command) {
    throw new Error(
      'Expected validate, validate-public, prepare, query, import, sync, context, export, rebuild, or remove with valid arguments',
    )
  }
  await command(args)
} catch (error) {
  const message = error instanceof Error ? error.message : 'Timeline operation failed'
  tell({ output: [], failure: { exitCode: 1, message } })
}
