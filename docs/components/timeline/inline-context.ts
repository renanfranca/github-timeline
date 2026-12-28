import type { InjectionKey } from 'vue'

import type { Detail, PublicEvent, RepositoryEntry } from '../../../src/timeline/dataset'

export type InlineContext = {
  details(event: PublicEvent): Promise<Detail | undefined>
  repository(event: PublicEvent): Promise<RepositoryEntry | undefined>
  repositoryHref(name: string): string
  showRepository(name: string): void
}

export const inlineContextKey: InjectionKey<InlineContext> = Symbol('inline-context')

// One shared request per file while it is pending or after it succeeded; a failure
// is forgotten so Retry requests the file again.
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
