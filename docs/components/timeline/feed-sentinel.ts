import type { Ref } from 'vue'

export class FeedSentinel {
  private observer: IntersectionObserver | undefined

  constructor(
    private readonly sentinel: Ref<HTMLElement | undefined>,
    private readonly onNearEnd: () => void,
  ) {}

  mount(): void {
    this.observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) this.checkNearEnd()
      },
      { rootMargin: '200px' },
    )
    if (this.sentinel.value) this.observer.observe(this.sentinel.value)
  }

  unmount(): void {
    this.observer?.disconnect()
  }

  checkNearEnd(): void {
    const bounds = this.sentinel.value?.getBoundingClientRect()
    if (bounds && bounds.top <= window.innerHeight + 200 && bounds.bottom >= 0) {
      this.onNearEnd()
    }
  }

  refresh(): void {
    if (this.observer && this.sentinel.value) {
      this.observer.unobserve(this.sentinel.value)
      this.observer.observe(this.sentinel.value)
    }
    this.checkNearEnd()
  }
}
