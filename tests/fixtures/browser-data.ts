import { createHash } from 'node:crypto'
import type { Page } from '@playwright/test'
import { parsePeriod } from '../../src/timeline/calendar'
import { opening } from './activity'
import type { TimelineEvent } from '../../src/timeline/events'
import type { Detail, RepositoryEntry } from '../../src/timeline/dataset'

export type ContextData = {
  details?: Record<string, Detail[]>
  repositories?: RepositoryEntry[]
  version?: number
}
const sha256 = (content: string) => createHash('sha256').update(content).digest('hex')

const events = [
  opening({
    id: 'merge',
    type: 'pr_merged',
    timestamp: '2026-11-30T12:28:52Z',
    relationship: 'accepted_pr',
    actor: { id: 9, login: 'maintainer' },
    author: { id: 6011616, login: 'renanfranca' },
    subject: 'Seed acceptance',
  }),
  opening({ subject: 'Seed opening' }),
  opening({
    id: 'star',
    type: 'star',
    timestamp: '2026-11-29T14:00:00Z',
    localDate: '2026-11-29',
    resource: {},
    subject: 'Starred example',
  }),
]
const defaultMonths: Record<string, TimelineEvent[]> = {
  '2026-12': [
    opening({
      id: 'december',
      timestamp: '2026-12-01T10:00:00Z',
      localDate: '2026-12-01',
      subject: 'December activity',
    }),
  ],
  '2026-11': events,
  '2026-10': [],
}
type View = { from: string; through: string; recentThrough: string; lastUpdated: string }
type Files = Map<string, string>

function addFile(files: Files, filename: string, data: object) {
  const content = JSON.stringify(data)
  files.set(filename, content)
  return { filename, digest: sha256(content) }
}

// The first and the last day of a month that the view shows.
function shownDays(month: string, view?: View): { from: string; to: string } {
  const { from, to } = parsePeriod(new URLSearchParams({ month }), '')
  if (!view) return { from, to }
  return {
    from: view.from > from ? view.from : from,
    to: view.through < to ? view.through : to,
  }
}

function addDetails(files: Files, month: string, details: Detail[]) {
  if (!details.length) return {}
  const filename = `details/${month.slice(0, 4)}/${month}.json`
  const file = addFile(files, filename, { version: 2, month, details })
  return { details: { ...file, count: details.length } }
}

function addMonth(
  files: Files,
  { month, rows, texts = [] }: { month: string; rows: TimelineEvent[]; texts?: Detail[] },
  view?: View,
) {
  const { from, to } = shownDays(month, view)
  if (from > to) return []
  const shown = rows.filter((row) => row.localDate >= from && row.localDate <= to)
  const details = texts.filter(({ id }) => shown.some((event) => event.id === id))
  const described = new Set(details.map(({ id }) => id))
  const events = shown.map((event) =>
    described.has(event.id) ? { ...event, details: true } : event,
  )
  const filename = `${month.slice(0, 4)}/${month}.json`
  const status = month === '2026-12' ? 'partial' : 'consulted'
  return [
    {
      month,
      count: events.length,
      ...addFile(files, filename, { version: 2, month, events }),
      coverage: [{ source: 'gharchive', from, to, status, reasons: [] }],
      ...addDetails(files, month, details),
    },
  ]
}

function addRepositories(files: Files, repositories?: RepositoryEntry[]) {
  if (!repositories) return null
  return addFile(files, 'repositories.json', { version: 2, repositories })
}

const windowOf = (view?: View) =>
  view && {
    window: { from: view.from, through: view.through },
    recentThrough: view.recentThrough,
    lastUpdated: view.lastUpdated,
  }

// Answers the public data requests of a page with the given months, and returns the files.
export async function fixtureData(
  page: Page,
  view?: View,
  months = defaultMonths,
  { details = {}, repositories, version = 2 }: ContextData = {},
) {
  const files: Files = new Map()
  addFile(files, 'manifest.json', {
    version,
    months: Object.entries(months).flatMap(([month, rows]) =>
      addMonth(files, { month, rows, texts: details[month] }, view),
    ),
    lastUpdated: '2026-12-20T00:00:00Z',
    gaps: [],
    repositories: addRepositories(files, repositories),
    ...windowOf(view),
  })
  await page.route('**/github-timeline/data/**', async (route) => {
    const filename = new URL(route.request().url()).pathname.split('/data/')[1]
    const body = files.get(filename)
    await route.fulfill({
      status: body ? 200 : 404,
      contentType: 'application/json',
      body: body ?? '',
    })
  })
  return files
}

export function monthlyRequests(page: Page) {
  const requests: string[] = []
  page.on('request', (request) => {
    if (/\/data\/\d{4}\//.test(request.url()))
      requests.push(new URL(request.url()).pathname.split('/data/')[1])
  })
  return requests
}
