import { createHash } from 'node:crypto'
import type { Page } from '@playwright/test'
import { parsePeriod } from '../../src/timeline/calendar'
import { opening } from './activity'
import type { TimelineEvent } from '../../src/timeline/events'

const events = [
  opening({ id: 'merge', type: 'pr_merged', timestamp: '2026-11-30T12:28:52Z', relationship: 'accepted_pr', actor: { id: 9, login: 'maintainer' }, author: { id: 6011616, login: 'renanfranca' }, subject: 'Seed acceptance' }),
  opening({ subject: 'Seed opening' }),
  opening({ id: 'star', type: 'star', timestamp: '2026-11-29T14:00:00Z', localDate: '2026-11-29', resource: {}, subject: 'Starred example' }),
]
const defaultMonths: Record<string, TimelineEvent[]> = {
  '2026-12': [opening({ id: 'december', timestamp: '2026-12-01T10:00:00Z', localDate: '2026-12-01', subject: 'December activity' })],
  '2026-11': events,
  '2026-10': [],
}
export async function fixtureData(page: Page, view?: { from: string; through: string; recentThrough: string; lastUpdated: string }, months = defaultMonths) {
  const files = new Map<string, string>()
  const entries = Object.entries(months).flatMap(([month, rows]) => {
    const from = month + '-01'
    const to = parsePeriod(new URLSearchParams({ month }), '').to
    if (view && (from > view.through || to < view.from)) return []
    const events = view ? rows.filter(row => row.localDate >= view.from && row.localDate <= view.through) : rows
    const filename = month.slice(0, 4) + '/' + month + '.json'
    const content = JSON.stringify({ version: 1, month, events })
    files.set(filename, content)
    return [{
      month, filename, count: events.length,
      digest: createHash('sha256').update(content).digest('hex'),
      coverage: [{ source: 'gharchive', from: view && view.from > from ? view.from : from, to: view && view.through < to ? view.through : to, status: month === '2026-12' ? 'partial' : 'consulted', reasons: [] }],
    }]
  })
  files.set('manifest.json', JSON.stringify({ version: 1, months: entries, lastUpdated: view?.lastUpdated ?? '2026-12-20T00:00:00Z', gaps: [], ...(view ? { window: { from: view.from, through: view.through }, recentThrough: view.recentThrough } : {}) }))
  await page.route('**/github-timeline/data/**', async route => {
    const filename = new URL(route.request().url()).pathname.split('/data/')[1]
    const body = files.get(filename)
    await route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: body ?? '' })
  })
  return files
}
