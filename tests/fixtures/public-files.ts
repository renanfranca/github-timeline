import type {
  DetailFile,
  Manifest,
  MonthEntry,
  RepositoryEntry,
} from '../../src/timeline/dataset'

export const manifestWith = (overrides: Partial<Manifest> = {}): Manifest => ({
  version: 2,
  lastUpdated: null,
  months: [],
  gaps: [],
  repositories: null,
  ...overrides,
})

export const monthEntry = (overrides: Partial<MonthEntry> = {}): MonthEntry => ({
  month: '2026-12',
  filename: '2026/2026-12.json',
  digest: '0'.repeat(64),
  count: 1,
  coverage: [],
  ...overrides,
})

export const detailFile = (month: string, id: string, text: string): DetailFile => ({
  version: 2,
  month,
  details: [{ id, kind: 'pr', text, capturedAt: `${month}-15T12:00:00Z` }],
})

export const describedRepository: RepositoryEntry = {
  id: 42,
  names: ['old/name', 'example/project'],
  fullName: 'example/project',
  description: 'Test',
  language: 'TypeScript',
  topics: ['timeline'],
  stars: 7,
  collectedAt: '2026-12-15T12:00:00Z',
  url: 'https://github.com/example/project',
}
