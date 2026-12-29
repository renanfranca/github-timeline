import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'

import { UnsupportedVersionError } from '../../../src/timeline/dataset'
import { parseSelection } from '../../../src/timeline/filters'

import { getManifest } from './data-access'
import {
  batchSize,
  canContinueLoading,
  FeedBuffer,
  isFeedExhausted,
  scopeSignature,
  type FeedFlags,
  type FeedScope,
  type PublishedWindow,
} from './feed-buffer'
import { FeedSentinel } from './feed-sentinel'

class FeedLoader {
  private readonly buffer = new FeedBuffer()
  private target = batchSize
  private controller: AbortController | undefined
  readonly sentinel = ref<HTMLElement>()
  private readonly watcher = new FeedSentinel(this.sentinel, () => this.loadMore())
  readonly hadEvents = this.buffer.hadEvents
  readonly loaded = this.buffer.loaded
  readonly displayedCount = this.buffer.displayedCount
  readonly visible = this.buffer.visible
  readonly grouped = this.buffer.grouped
  readonly retrying = ref(false)
  readonly loading = ref(true)
  readonly failure = ref(false)
  readonly invalid = ref(false)
  readonly unsupported = ref(false)
  readonly hasMore = computed(() => this.buffer.hasMore(this.published.available.value))
  readonly exhausted = computed(() =>
    isFeedExhausted(Boolean(this.scope.manifest.value), this.flags()),
  )

  constructor(
    private readonly scope: FeedScope,
    private readonly published: PublishedWindow,
  ) {}

  async read(query: string): Promise<void> {
    this.controller?.abort()
    const active = new AbortController()
    this.controller = active
    this.resetForRead()
    try {
      this.scope.selection.value = parseSelection(new URLSearchParams(query))
    } catch {
      this.invalid.value = true
      this.loading.value = false
      return
    }
    await this.loadBatch(active)
  }

  loadMore(): void {
    if (!this.controller || !canContinueLoading(this.flags())) return
    this.target = this.displayedCount.value + batchSize
    this.loadBatch(this.controller).catch(() => {})
  }

  async retry(focusContinuation: (previousIds: Set<string>) => void): Promise<void> {
    if (!this.controller || !this.canRetry()) return
    const active = this.controller
    const previousIds = new Set(this.visible.value.map((row) => row.id))
    this.retrying.value = true
    await this.loadBatch(active, true)
    if (active.signal.aborted) return
    if (!this.failure.value) focusContinuation(previousIds)
    this.retrying.value = false
    await nextTick()
    this.resumeAutomaticLoading(active)
  }

  mount(): void {
    this.watcher.mount()
  }

  unmount(): void {
    this.controller?.abort()
    this.watcher.unmount()
  }

  private canRetry(): boolean {
    return this.failure.value && !this.loading.value && !this.retrying.value
  }

  private flags(): FeedFlags {
    return {
      loading: this.loading.value,
      retrying: this.retrying.value,
      failure: this.failure.value,
      invalid: this.invalid.value,
      unsupported: this.unsupported.value,
      hasMore: this.hasMore.value,
    }
  }

  private resetForRead(): void {
    this.invalid.value = false
    this.unsupported.value = false
    this.failure.value = false
    this.retrying.value = false
    this.scope.manifest.value = undefined
    this.scope.selection.value = undefined
    this.buffer.resetAll()
    this.target = batchSize
  }

  private async loadBatch(active: AbortController, refresh = false): Promise<void> {
    this.loading.value = true
    this.failure.value = false
    try {
      await this.fill(active, refresh)
    } catch (error) {
      if (!active.signal.aborted) this.fail(error)
    }
    if (!active.signal.aborted) await this.settle(active)
  }

  private async fill(active: AbortController, refresh: boolean): Promise<void> {
    if (refresh || !this.scope.manifest.value) await this.refreshManifest(active)
    if (active.signal.aborted) return
    await this.buffer.fillTo(
      this.target,
      this.published,
      active.signal,
      this.scope.selection.value,
    )
  }

  private fail(error: unknown): void {
    if (error instanceof UnsupportedVersionError) this.unsupported.value = true
    else this.failure.value = true
  }

  private async settle(active: AbortController): Promise<void> {
    this.buffer.reveal(this.target)
    this.loading.value = false
    await nextTick()
    this.resumeAutomaticLoading(active)
  }

  private async refreshManifest(active: AbortController): Promise<void> {
    const updated = await getManifest(active.signal)
    if (active.signal.aborted) return
    const previousScope = scopeSignature(this.published)
    this.scope.manifest.value = updated
    if (scopeSignature(this.published) !== previousScope) this.buffer.resetPrefix()
  }

  private resumeAutomaticLoading(active: AbortController): void {
    if (active.signal.aborted || !canContinueLoading(this.flags())) return
    this.watcher.refresh()
  }
}

export function useFeed(scope: FeedScope, published: PublishedWindow): FeedLoader {
  const feed = new FeedLoader(scope, published)
  onMounted(() => feed.mount())
  onUnmounted(() => feed.unmount())
  return feed
}
