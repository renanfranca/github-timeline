export type ObserverEntry = { isIntersecting: boolean }

export class FakeIntersectionObserver {
  private readonly originalObserver = globalThis.IntersectionObserver
  private readonly originalBounds = HTMLElement.prototype.getBoundingClientRect
  private readonly originalHeight = window.innerHeight
  private callback: ((entries: ObserverEntry[]) => void) | undefined
  options: IntersectionObserverInit | undefined
  observed: Element[] = []
  unobserved: Element[] = []
  disconnected = 0
  rect = new DOMRect(0, 5000, 0, 0)

  constructor() {
    globalThis.IntersectionObserver = this.makeObserverClass()
    HTMLElement.prototype.getBoundingClientRect = () => this.rect
  }

  private makeObserverClass(): typeof IntersectionObserver {
    const record = (
      callback: IntersectionObserverCallback,
      instance: IntersectionObserver,
      options?: IntersectionObserverInit,
    ): void => {
      this.callback = (entries) =>
        callback(entries as IntersectionObserverEntry[], instance)
      this.options = options
    }
    const observed = this.observed
    const unobserved = this.unobserved
    const onDisconnect = (): void => {
      this.disconnected += 1
    }

    return class implements IntersectionObserver {
      readonly root = null
      readonly rootMargin = '200px'
      readonly thresholds = [0]

      constructor(
        callback: IntersectionObserverCallback,
        options?: IntersectionObserverInit,
      ) {
        record(callback, this, options)
      }

      observe(target: Element): void {
        observed.push(target)
      }

      unobserve(target: Element): void {
        unobserved.push(target)
      }

      disconnect(): void {
        onDisconnect()
      }

      takeRecords(): IntersectionObserverEntry[] {
        return []
      }
    }
  }

  setViewport(height: number, top: number, bottom = top + 10): void {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
    this.rect = new DOMRect(0, top, 10, bottom - top)
  }

  trigger(isIntersecting: boolean): void {
    this.callback?.([{ isIntersecting }])
  }

  triggerEntries(entries: ObserverEntry[]): void {
    this.callback?.(entries)
  }

  restore(): void {
    globalThis.IntersectionObserver = this.originalObserver
    HTMLElement.prototype.getBoundingClientRect = this.originalBounds
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      value: this.originalHeight,
    })
  }
}
