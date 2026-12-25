import { computed, nextTick, onMounted, onUnmounted, ref, type ComputedRef, type Ref } from 'vue'
import { UnsupportedVersionError, type Manifest, type MonthEntry, type PublicEvent } from '../../../src/timeline/dataset'
import type { Period } from '../../../src/timeline/calendar'
import { filterEvents, parseSelection, type Selection } from '../../../src/timeline/filters'
import { getManifest, getMonth } from './data-access'

type Scope = { manifest: Ref<Manifest | undefined>; selection: Ref<Selection | undefined> }
type PublishedWindow = { selectedVisiblePeriod: ComputedRef<Period | undefined>; available: ComputedRef<MonthEntry[]> }

const batchSize = 30

function groupByDay(events: PublicEvent[]): [string, PublicEvent[]][] {
  const groups = new Map<string, PublicEvent[]>()
  for (const event of events) {
    const group = groups.get(event.localDate) ?? []
    group.push(event)
    groups.set(event.localDate, group)
  }
  return [...groups.entries()]
}

class FeedLoader {
  private readonly matches = ref<PublicEvent[]>([])
  private readonly seen = new Set<string>()
  private readonly cache = new Map<string, { entry: MonthEntry; rows: PublicEvent[] }>()
  private target = batchSize
  private observer: IntersectionObserver | undefined
  private controller: AbortController | undefined
  readonly hadEvents = ref(false)
  readonly displayedCount = ref(0)
  readonly sentinel = ref<HTMLElement>()
  readonly retrying = ref(false)
  readonly loading = ref(true)
  readonly failure = ref(false)
  readonly invalid = ref(false)
  readonly unsupported = ref(false)
  readonly loaded = ref<string[]>([])
  private readonly scopeKey = computed(() => JSON.stringify([
    this.published.selectedVisiblePeriod.value?.from, this.published.selectedVisiblePeriod.value?.to,
    this.published.available.value.map(entry => [entry.month, entry.digest, entry.count]),
  ]))
  private readonly remaining = computed(() => this.published.available.value.slice(this.loaded.value.length))
  readonly visible = computed(() => this.matches.value.slice(0, this.displayedCount.value))
  readonly hasMore = computed(() => this.remaining.value.length > 0 || this.matches.value.length > this.displayedCount.value)
  readonly exhausted = computed(() => !!this.scope.manifest.value && !this.loading.value && !this.failure.value && !this.invalid.value && !this.unsupported.value && !this.hasMore.value)
  readonly grouped = computed(() => groupByDay(this.visible.value))

  constructor(private readonly scope: Scope, private readonly published: PublishedWindow) {}

  async read(query: string): Promise<void> {
    this.controller?.abort()
    const active = new AbortController()
    this.controller = active
    this.loading.value = true
    this.invalid.value = false
    this.unsupported.value = false
    this.failure.value = false
    this.retrying.value = false
    this.scope.manifest.value = undefined
    this.scope.selection.value = undefined
    this.resetPrefix()
    this.displayedCount.value = 0
    this.target = batchSize
    this.cache.clear()
    try {
      this.scope.selection.value = parseSelection(new URLSearchParams(query))
    } catch {
      this.invalid.value = true
      this.loading.value = false
      return
    }
    await this.loadBatch(active, false)
  }

  loadMore(): void {
    if (!this.controller || this.loading.value || this.retrying.value || this.failure.value || this.invalid.value || !this.hasMore.value) return
    this.target = this.displayedCount.value + batchSize
    void this.loadBatch(this.controller, false)
  }

  async retry(focusContinuation: (previousIds: Set<string>) => void): Promise<void> {
    if (!this.controller || !this.failure.value || this.loading.value || this.retrying.value) return
    const active = this.controller
    const previousIds = new Set(this.visible.value.map(row => row.id))
    this.retrying.value = true
    await this.loadBatch(active, true)
    if (active.signal.aborted) return
    if (!this.failure.value) focusContinuation(previousIds)
    this.retrying.value = false
    await nextTick()
    this.resumeAutomaticLoading(active)
  }

  mount(): void {
    this.observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) this.checkNearEnd()
    }, { rootMargin: '200px' })
    if (this.sentinel.value) this.observer.observe(this.sentinel.value)
  }

  unmount(): void {
    this.controller?.abort()
    this.observer?.disconnect()
  }

  private resetPrefix(): void {
    this.matches.value = []
    this.seen.clear()
    this.hadEvents.value = false
    this.loaded.value = []
  }

  private async loadBatch(active: AbortController, refresh: boolean): Promise<void> {
    this.loading.value = true
    this.failure.value = false
    try {
      if ((refresh || !this.scope.manifest.value) && !await this.refreshManifest(active)) return
      while (this.remaining.value.length && this.matches.value.length < this.target) {
        if (!await this.consumeNextMonth(active)) return
      }
    } catch (error) {
      if (active.signal.aborted) return
      if (error instanceof UnsupportedVersionError) this.unsupported.value = true
      else this.failure.value = true
    } finally {
      if (!active.signal.aborted) {
        this.displayedCount.value = Math.min(this.target, this.matches.value.length)
        this.loading.value = false
        await nextTick()
        this.resumeAutomaticLoading(active)
      }
    }
  }

  private async refreshManifest(active: AbortController): Promise<boolean> {
    const updated = await getManifest(active.signal)
    if (active.signal.aborted) return false
    const previousScope = this.scopeKey.value
    this.scope.manifest.value = updated
    if (this.scopeKey.value !== previousScope) this.resetPrefix()
    return true
  }

  private async consumeNextMonth(active: AbortController): Promise<boolean> {
    const entry = this.remaining.value[0]
    const cached = this.cache.get(entry.month)
    const rows = cached?.entry.digest === entry.digest && cached.entry.count === entry.count
      ? cached.rows : await getMonth(entry, active.signal)
    if (active.signal.aborted) return false
    this.cache.set(entry.month, { entry, rows })
    this.hadEvents.value ||= rows.length > 0
    for (const row of filterEvents(rows, { ...this.scope.selection.value, period: this.published.selectedVisiblePeriod.value })) {
      if (this.seen.has(row.id)) continue
      this.seen.add(row.id)
      this.matches.value.push(row)
    }
    this.loaded.value.push(entry.month)
    return true
  }

  private checkNearEnd(): void {
    const bounds = this.sentinel.value?.getBoundingClientRect()
    if (bounds && bounds.top <= window.innerHeight + 200 && bounds.bottom >= 0) this.loadMore()
  }

  private resumeAutomaticLoading(active: AbortController): void {
    if (active.signal.aborted || this.loading.value || this.retrying.value || this.failure.value || this.invalid.value || !this.hasMore.value) return
    if (this.observer && this.sentinel.value) {
      this.observer.unobserve(this.sentinel.value)
      this.observer.observe(this.sentinel.value)
    }
    this.checkNearEnd()
  }
}

export function useFeed(scope: Scope, published: PublishedWindow): FeedLoader {
  const feed = new FeedLoader(scope, published)
  onMounted(() => feed.mount())
  onUnmounted(() => feed.unmount())
  return feed
}
