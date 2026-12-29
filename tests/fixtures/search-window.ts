import type { Acquisition } from '../../scripts/timeline/acquisition'
import { acquireSearch } from '../../scripts/timeline/synchronize'

import {
  day,
  interval,
  searchBody,
  syncRouteClient,
  type RecordedCall,
} from './sync-harness'

export const instant = '2026-12-19T10:00:00Z'

export const oneDay = day('2026-12-19')

export const twoDays = interval('2026-12-18', '2026-12-19')

export const limitation = 'search-index-and-default-branch-limits'

// Answers only the commit search, and stops saturating so that no window splits forever.
export async function commitSearch(
  answer: (call: RecordedCall) => unknown,
  period = oneDay,
): Promise<Acquisition & { calls: RecordedCall[] }> {
  const { client, calls } = syncRouteClient({
    '/search/commits': (call: RecordedCall) => {
      const asked = calls.filter((item) => item.path === call.path).length
      return asked > 12 ? searchBody() : answer(call)
    },
  })
  const result = await acquireSearch(client, period)
  return { ...result, calls: calls.filter((call) => call.path === '/search/commits') }
}
