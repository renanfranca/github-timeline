import { ref } from 'vue'

import { usePublishedWindow } from '../../docs/components/timeline/published-window'
import type { Manifest } from '../../src/timeline/dataset'
import { parseSelection } from '../../src/timeline/filters'

export const manifest = (overrides: Partial<Manifest> = {}): Manifest => ({
  version: 2,
  lastUpdated: null,
  months: [],
  gaps: [],
  repositories: null,
  ...overrides,
})

export const published = (value: Manifest, query = '') =>
  usePublishedWindow(ref(value), ref(parseSelection(new URLSearchParams(query))))

export const december = (coverage: Manifest['months'][number]['coverage']) => ({
  month: '2026-12',
  filename: '2026/2026-12.json',
  digest: '0'.repeat(64),
  count: 1,
  coverage,
})
