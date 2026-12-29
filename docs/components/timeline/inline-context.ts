import type { InjectionKey } from 'vue'

import type { Detail, PublicEvent, RepositoryEntry } from '../../../src/timeline/dataset'

import type { Locale } from './messages'

export type InlinePanel = {
  event: PublicEvent
  locale: Locale
  open: boolean
  panelId: string
}

export type Load<T> = { state: 'idle' | 'loading' | 'error' | 'ready'; value?: T }

export type InlineContext = {
  details(event: PublicEvent): Promise<Detail | undefined>
  repository(event: PublicEvent): Promise<RepositoryEntry | undefined>
  repositoryHref(name: string): string
  showRepository(name: string): void
}

export const inlineContextKey: InjectionKey<InlineContext> = Symbol('inline-context')

// A failed request is forgotten, so Retry asks for the file again.
export function onceWhileSuccessful<T>(): (
  key: string,
  load: () => Promise<T>,
) => Promise<T> {
  const cache = new Map<string, Promise<T>>()
  return (key: string, load: () => Promise<T>): Promise<T> => {
    let pending = cache.get(key)
    if (!pending) {
      pending = load()
      cache.set(key, pending)
      pending.catch(() => {
        cache.delete(key)
      })
    }
    return pending
  }
}
