import { provide, type Ref } from 'vue'
import type { Detail, Manifest, RepositoryEntry } from '../../../src/timeline/dataset'
import { selectionParams, type Selection } from '../../../src/timeline/filters'
import { getDetails, getRepositories } from './data-access'
import { inlineContextKey, onceWhileSuccessful } from './inline-context'

export function provideInlineContext(manifest: Ref<Manifest | undefined>, selection: Ref<Selection | undefined>, navigate: (next: Selection) => void): void {
  const detailFiles = onceWhileSuccessful<Map<string, Detail>>()
  const repositoryFile = onceWhileSuccessful<RepositoryEntry[]>()
  provide(inlineContextKey, {
    async details(event) {
      const entry = manifest.value?.months.find(item => item.month === event.localDate.slice(0, 7))
      if (!entry?.details) throw new Error('No published details')
      const details = entry.details
      return (await detailFiles(details.filename + ':' + details.digest, () => getDetails(entry))).get(event.id)
    },
    async repository(event) {
      const current = manifest.value
      if (!current) throw new Error('No manifest')
      const entries = await repositoryFile(current.repositories?.digest ?? 'none', () => getRepositories(current))
      const name = event.repository.name.toLowerCase()
      return entries.find(entry => event.repository.id !== undefined && entry.id === event.repository.id) ??
        entries.find(entry => entry.names.some(item => item.toLowerCase() === name))
    },
    repositoryHref(repo) {
      const query = selection.value ? selectionParams({ ...selection.value, repo }).toString() : new URLSearchParams({ repo }).toString()
      return window.location.pathname + '?' + query
    },
    showRepository(repo) {
      if (selection.value) navigate({ ...selection.value, repo })
    },
  })
}
