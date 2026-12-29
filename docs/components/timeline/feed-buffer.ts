import { computed, ref, type ComputedRef, type Ref } from 'vue'

import type { Period } from '../../../src/timeline/calendar'
import type { Manifest, MonthEntry, PublicEvent } from '../../../src/timeline/dataset'
import { filterEvents, type Selection } from '../../../src/timeline/filters'

import { getMonth } from './data-access'

export type FeedScope = {
  manifest: Ref<Manifest | undefined>
  selection: Ref<Selection | undefined>
}

export type PublishedWindow = {
  selectedVisiblePeriod: ComputedRef<Period | undefined>
  available: ComputedRef<MonthEntry[]>
}

export const batchSize = 30

export type FeedFlags = {
  loading: boolean
  retrying: boolean
  failure: boolean
  invalid: boolean
  unsupported: boolean
  hasMore: boolean
}

export function canContinueLoading(flags: FeedFlags): boolean {
  return (
    !flags.loading && !flags.retrying && !flags.failure && !flags.invalid && flags.hasMore
  )
}

export function isFeedExhausted(hasManifest: boolean, flags: FeedFlags): boolean {
  const { loading, failure, invalid, unsupported, hasMore } = flags
  return hasManifest && ![loading, failure, invalid, unsupported, hasMore].includes(true)
}

export function groupByDay(events: PublicEvent[]): [string, PublicEvent[]][] {
  const groups = new Map<string, PublicEvent[]>()
  for (const event of events) {
    const group = groups.get(event.localDate) ?? []
    group.push(event)
    groups.set(event.localDate, group)
  }
  return [...groups.entries()]
}

export function scopeSignature(published: PublishedWindow): string {
  const period = published.selectedVisiblePeriod.value
  const entries = published.available.value.map((e) => [e.month, e.digest, e.count])
  return JSON.stringify([period?.from, period?.to, entries])
}

export class FeedBuffer {
  private readonly seen = new Set<string>()
  private readonly cache = new Map<string, { entry: MonthEntry; rows: PublicEvent[] }>()
  readonly matches = ref<PublicEvent[]>([])
  readonly hadEvents = ref(false)
  readonly loaded = ref<string[]>([])
  readonly displayedCount = ref(0)
  readonly visible = computed(() =>
    this.matches.value.slice(0, this.displayedCount.value),
  )
  readonly grouped = computed(() => groupByDay(this.visible.value))

  resetPrefix(): void {
    this.matches.value = []
    this.seen.clear()
    this.hadEvents.value = false
    this.loaded.value = []
  }

  resetAll(): void {
    this.resetPrefix()
    this.displayedCount.value = 0
    this.cache.clear()
  }

  remaining(available: MonthEntry[]): MonthEntry[] {
    return available.slice(this.loaded.value.length)
  }

  hasMore(available: MonthEntry[]): boolean {
    return (
      this.remaining(available).length > 0 ||
      this.matches.value.length > this.displayedCount.value
    )
  }

  reveal(target: number): void {
    this.displayedCount.value = Math.min(target, this.matches.value.length)
  }

  async fillTo(
    target: number,
    published: PublishedWindow,
    signal: AbortSignal,
    selection: Selection | undefined,
  ): Promise<void> {
    while (
      this.remaining(published.available.value).length &&
      this.matches.value.length < target
    ) {
      const entry = this.remaining(published.available.value)[0]
      const ok = await this.readMonth(
        entry,
        signal,
        selection,
        published.selectedVisiblePeriod.value,
      )
      if (!ok) return
    }
  }

  private async readMonth(
    entry: MonthEntry,
    signal: AbortSignal,
    selection: Selection | undefined,
    period: Period | undefined,
  ): Promise<boolean> {
    const cached = this.cache.get(entry.month)
    const rows =
      cached?.entry.digest === entry.digest && cached.entry.count === entry.count
        ? cached.rows
        : await getMonth(entry, signal)
    if (signal.aborted) return false
    this.cache.set(entry.month, { entry, rows })
    this.append(entry, rows, selection, period)
    return true
  }

  private append(
    entry: MonthEntry,
    rows: PublicEvent[],
    selection: Selection | undefined,
    period: Period | undefined,
  ): void {
    this.hadEvents.value ||= rows.length > 0
    for (const row of filterEvents(rows, { ...selection, period })) {
      if (this.seen.has(row.id)) continue
      this.seen.add(row.id)
      this.matches.value.push(row)
    }
    this.loaded.value.push(entry.month)
  }
}
