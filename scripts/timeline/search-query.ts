import { z } from 'zod'

import { civilDate, utcBounds } from '../../src/timeline/calendar'

import { periodOf, type Bounds } from './acquisition'
import type { SearchAction } from './normalize-primitives'

export type SearchQuery = {
  action: SearchAction
  path: string
  qualifiers: string[]
  field: string
}

const issues = '/search/issues'

export const searches: SearchQuery[] = [
  { action: 'pr_opened', path: issues, qualifiers: ['is:pr'], field: 'created' },
  {
    action: 'pr_merged',
    path: issues,
    qualifiers: ['is:pr', 'is:merged'],
    field: 'merged',
  },
  { action: 'issue_opened', path: issues, qualifiers: ['is:issue'], field: 'created' },
  {
    action: 'commit',
    path: '/search/commits',
    qualifiers: [],
    field: 'author-date',
  },
]

const searchPage = z.object({
  total_count: z.number(),
  incomplete_results: z.boolean(),
  items: z.array(z.unknown()),
})

function toSecond(instant: number): string {
  return new Date(instant).toISOString().slice(0, 19) + 'Z'
}

export function searchUrl(query: SearchQuery, bounds: Bounds): string {
  const from = toSecond(Date.parse(bounds.start))
  const to = toSecond(Date.parse(bounds.end) - 1)
  const range = `${query.field}:${from}..${to}`
  const q = ['is:public', ...query.qualifiers, 'author:renanfranca', range].join(' ')
  return `${query.path}?${new URLSearchParams({ q, per_page: '100' }).toString()}`
}

export function halves(bounds: Bounds): Bounds[] {
  const { from, to } = periodOf(bounds)
  const start = civilDate(from)
  const days = Math.floor(start.until(civilDate(to)).days / 2)
  const middle = start.add({ days }).toString()
  const split = utcBounds({ from: middle, to: middle }).end
  return [
    { start: bounds.start, end: split },
    { start: split, end: bounds.end },
  ]
}

export function parseSearchPage(body: unknown): {
  expected: number
  saturated: boolean
  items: unknown[]
} {
  const {
    total_count: count,
    incomplete_results: partial,
    items,
  } = searchPage.parse(body)
  const saturated = count > 1000 || partial
  return { expected: saturated ? Infinity : count, saturated, items }
}
