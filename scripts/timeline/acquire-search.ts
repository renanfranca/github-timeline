import { utcBounds } from '../../src/timeline/calendar'

import { periodOf, type Acquisition, type Bounds } from './acquisition'
import { type GitHubRest, nextPage } from './adapters/github-rest'
import { DayOutcomes } from './day-outcomes'
import type { DayRange } from './day-progress'
import { KnownEvents } from './known-events'
import { SearchHits } from './search-hits'
import {
  halves,
  parseSearchPage,
  searches,
  searchUrl,
  type SearchQuery,
} from './search-query'

const mostPages = 10

type PagesOutcome = 'incomplete' | 'divisible' | undefined

function outcomeOf(
  next: string | undefined,
  seen: number,
  expected: number,
): PagesOutcome {
  return !next && seen >= expected ? undefined : 'incomplete'
}

class SearchCollector {
  private readonly outcomes: DayOutcomes
  private readonly hits: SearchHits

  constructor(
    private readonly client: GitHubRest,
    known: KnownEvents,
    bounds: Bounds,
  ) {
    const limitation = 'search-index-and-default-branch-limits'
    this.outcomes = new DayOutcomes({ source: 'rest-search', bounds, limitation })
    this.hits = new SearchHits(client, known, this.outcomes)
  }

  async collect(bounds: Bounds): Promise<Acquisition> {
    for (const query of searches) await this.searchWindow(query, bounds)
    return this.outcomes.finish(this.hits.events, this.hits.captures)
  }

  private async searchWindow(query: SearchQuery, bounds: Bounds): Promise<void> {
    const period = periodOf(bounds)
    try {
      const outcome = await this.readPages(query, bounds)
      if (outcome === 'incomplete') this.outcomes.note(period, 'search-incomplete', true)
      if (outcome !== 'divisible') return
      for (const half of halves(bounds)) await this.searchWindow(query, half)
    } catch {
      this.outcomes.note(period, 'search-failed', true)
    }
  }

  private async readPages(query: SearchQuery, bounds: Bounds): Promise<PagesOutcome> {
    const { from, to } = periodOf(bounds)
    let next: string | undefined = searchUrl(query, bounds)
    let expected = 0
    let seen = 0
    for (let read = 0; next && read < mostPages; read++) {
      const { headers, body, capturedAt } = await this.client.request(next)
      const page = parseSearchPage(body)
      if (page.saturated && from < to) return 'divisible'
      seen += page.items.length
      expected = Math.max(expected, page.expected)
      await this.processAll(page.items, query, bounds, capturedAt)
      next = nextPage(headers, next)
    }
    return outcomeOf(next, seen, expected)
  }

  private async processAll(
    items: unknown[],
    { action }: SearchQuery,
    bounds: Bounds,
    capturedAt: string,
  ): Promise<void> {
    for (const item of items) await this.hits.process(item, action, bounds, capturedAt)
  }
}

export async function acquireSearch(
  client: GitHubRest,
  period: DayRange,
  known = new KnownEvents(),
  bounds = utcBounds(period),
): Promise<Acquisition> {
  return new SearchCollector(client, known, bounds).collect(bounds)
}
