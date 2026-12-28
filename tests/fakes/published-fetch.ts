import { createHash } from 'node:crypto'

import { monthFilename, type Manifest } from '../../src/timeline/dataset'
import type { TimelineEvent } from '../../src/timeline/events'

type MonthQueue = Array<() => Promise<Response>>

function sha256(content: string): string {
  return createHash('sha256').update(content).digest('hex')
}

function jsonResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function buildFiles(
  months: Record<string, TimelineEvent[]>,
  overrides: Partial<Manifest> = {},
): { files: Map<string, string>; manifest: Manifest } {
  const files = new Map<string, string>()
  const entries = Object.entries(months).map(([month, events]) => {
    const filename = monthFilename(month)
    const content = JSON.stringify({ version: 2, month, events })
    files.set(filename, content)

    return {
      month,
      filename,
      count: events.length,
      digest: sha256(content),
      coverage: [],
    }
  })
  const manifest: Manifest = {
    version: 2,
    lastUpdated: null,
    gaps: [],
    repositories: null,
    months: entries,
    ...overrides,
  }
  files.set('manifest.json', JSON.stringify(manifest))

  return { files, manifest }
}

function monthFromFile(filename: string): string | undefined {
  return /^\d{4}\/(\d{4}-\d{2})\.json$/.exec(filename)?.[1]
}

export class FakePublishedFetch {
  private readonly originalFetch = globalThis.fetch
  private readonly queues = new Map<string, MonthQueue>()
  private readonly manifestQueue: MonthQueue = []
  private files = new Map<string, string>()
  readonly requestedMonths: string[] = []
  manifestRequests = 0

  constructor() {
    globalThis.fetch = (input) => this.handle(input)
  }

  publish(
    months: Record<string, TimelineEvent[]>,
    overrides: Partial<Manifest> = {},
  ): Manifest {
    const built = buildFiles(months, overrides)
    this.files = built.files

    return built.manifest
  }

  failMonthOnce(month: string): void {
    this.enqueue(month, async () => new Response('Unavailable', { status: 500 }))
  }

  failManifestOnce(): void {
    this.manifestQueue.push(async () => new Response('Unavailable', { status: 500 }))
  }

  deferManifestOnce(status = 200): () => void {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    this.manifestQueue.push(async () => {
      await gate

      return status === 200
        ? this.storedResponse('manifest.json')
        : new Response('Unavailable', { status })
    })

    return release
  }

  tamperManifestCount(month: string, wrongCount: number): void {
    const manifest = JSON.parse(this.files.get('manifest.json') ?? '{}') as Manifest
    manifest.months = manifest.months.map((entry) =>
      entry.month === month ? { ...entry, count: wrongCount } : entry,
    )
    this.files.set('manifest.json', JSON.stringify(manifest))
  }

  deferMonthOnce(month: string): () => void {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    this.enqueue(month, async () => {
      await gate

      return this.storedResponse(monthFilename(month))
    })

    return release
  }

  restore(): void {
    globalThis.fetch = this.originalFetch
  }

  private enqueue(month: string, handler: () => Promise<Response>): void {
    const queue = this.queues.get(month) ?? []
    queue.push(handler)
    this.queues.set(month, queue)
  }

  private storedResponse(filename: string): Response {
    const body = this.files.get(filename)

    return body ? jsonResponse(body) : new Response('Not found', { status: 404 })
  }

  private async handle(input: RequestInfo | URL): Promise<Response> {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const filename = url.split('/data/')[1] ?? ''
    if (filename === 'manifest.json') {
      this.manifestRequests += 1
      const next = this.manifestQueue.shift()
      if (next) return next()

      return this.storedResponse(filename)
    }
    const month = monthFromFile(filename)
    if (month) {
      this.requestedMonths.push(month)
      const next = this.queues.get(month)?.shift()
      if (next) return next()
    }

    return this.storedResponse(filename)
  }
}

export function installTimelineDomStubs(): () => void {
  const originalObserver = globalThis.IntersectionObserver
  const originalBounds = HTMLElement.prototype.getBoundingClientRect
  globalThis.IntersectionObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof IntersectionObserver
  HTMLElement.prototype.getBoundingClientRect = () => new DOMRect(0, 5000, 0, 0)

  return () => {
    globalThis.IntersectionObserver = originalObserver
    HTMLElement.prototype.getBoundingClientRect = originalBounds
  }
}

export function monthRows(
  month: string,
  count: number,
  makeRow: (id: string, month: string) => TimelineEvent,
): TimelineEvent[] {
  return Array.from({ length: count }, (_, index) => {
    const id = `${month}-${String(index).padStart(3, '0')}`

    return makeRow(id, month)
  })
}
