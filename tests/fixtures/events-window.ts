import { acquireEventsWindow } from '../../scripts/timeline/acquire-events'
import type { Acquisition } from '../../scripts/timeline/acquisition'

import {
  day,
  interval,
  pagedJson,
  syncRouteClient,
  type RecordedCall,
} from './sync-harness'

type Options = Parameters<typeof acquireEventsWindow>[2]

type Collected = Acquisition & { calls: RecordedCall[] }

export const now = Date.parse('2026-12-20T12:00:00Z')

const feed = '/users/renanfranca/events/public'

export const limitation = 'events-retention-limit'

export const twoDays = interval('2026-12-18', '2026-12-19')

export async function collected(
  pages: unknown[][],
  period = day('2026-12-19'),
  options: Options = {},
): Promise<Collected> {
  const { client, calls } = syncRouteClient({
    [feed]: (call: RecordedCall) => {
      const page = Number(call.page)
      const next = `https://api.github.com${feed}?per_page=100&page=${page + 1}`
      return pagedJson(pages[page - 1], page < pages.length ? next : undefined)
    },
  })
  const result = await acquireEventsWindow(client, period, { now, ...options })
  return { ...result, calls: calls.filter((call) => call.path === feed) }
}

export const reasonsByRange = ({ coverage }: Acquisition): unknown[] =>
  coverage.map(({ from, to, reasons }) => [from, to, reasons])
