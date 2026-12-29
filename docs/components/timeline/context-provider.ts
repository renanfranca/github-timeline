import { provide, type Ref } from 'vue'

import type {
  Detail,
  Manifest,
  PublicEvent,
  RepositoryEntry,
} from '../../../src/timeline/dataset'
import { selectionParams, type Selection } from '../../../src/timeline/filters'

import { getDetails, getRepositories } from './data-access'
import {
  inlineContextKey,
  onceWhileSuccessful,
  type InlineContext,
} from './inline-context'

function findRepositoryEntry(
  entries: RepositoryEntry[],
  event: PublicEvent,
): RepositoryEntry | undefined {
  const name = event.repository.name.toLowerCase()
  const byId = entries.find(
    (entry) => event.repository.id !== undefined && entry.id === event.repository.id,
  )
  return (
    byId ??
    entries.find((entry) => entry.names.some((item) => item.toLowerCase() === name))
  )
}

function publishedFiles(
  manifest: Ref<Manifest | undefined>,
): Pick<InlineContext, 'details' | 'repository'> {
  const detailFiles = onceWhileSuccessful<Map<string, Detail>>()
  const repositoryFile = onceWhileSuccessful<RepositoryEntry[]>()
  return {
    async details(event): Promise<Detail | undefined> {
      const month = event.localDate.slice(0, 7)
      const entry = manifest.value?.months.find((item) => item.month === month)
      if (!entry?.details) throw new Error('No published details')
      const loaded = await detailFiles(entry.details.digest, () => getDetails(entry))
      return loaded.get(event.id)
    },
    async repository(event): Promise<RepositoryEntry | undefined> {
      const current = manifest.value
      if (!current) throw new Error('No manifest')
      if (!current.repositories) return undefined
      const entries = await repositoryFile(current.repositories.digest, () =>
        getRepositories(current),
      )
      return findRepositoryEntry(entries, event)
    },
  }
}

export function provideInlineContext(
  manifest: Ref<Manifest | undefined>,
  selection: Ref<Selection | undefined>,
  navigate: (next: Selection) => void,
): void {
  provide(inlineContextKey, {
    ...publishedFiles(manifest),
    repositoryHref(repo): string {
      const params = selection.value
        ? selectionParams({ ...selection.value, repo })
        : new URLSearchParams({ repo })
      return window.location.pathname + '?' + params.toString()
    },
    showRepository(repo): void {
      if (selection.value) navigate({ ...selection.value, repo })
    },
  })
}
