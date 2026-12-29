import type { TimelineEvent } from '../../src/timeline/events'
import { filterEvents, parseSelection, selectionParams } from '../../src/timeline/filters'

export const selectionOf = (query: string) => parseSelection(new URLSearchParams(query))

// What the page shows for an address, and the address that it writes back.
export function selected(events: TimelineEvent[], query: string) {
  const selection = selectionOf(query)
  return {
    address: selectionParams(selection).toString(),
    period: selection.period,
    ids: filterEvents(events, selection).map((event) => event.id),
  }
}
