import type { Page } from '@playwright/test'

import { fixtureData, type ContextData } from '../../fixtures/browser-data'
import type { Detail, RepositoryEntry } from '../../../src/timeline/dataset'
import {
  decemberPr,
  hostileRow,
  longRow,
  months,
  prOpen,
  reviewComment,
} from './inline-context-data'

export const hostile = [
  '<script>window.hacked = true</script>',
  '',
  '<img src="https://example.com/x.png" onerror="window.hacked = true">',
  '',
  '![diagram](https://example.com/diagram.png)',
  '',
  '[safe](https://example.com/safe) [bad](javascript:window.hacked=true) [plain](http://example.com)',
  '',
  '| column | other |',
  '| ------ | ----- |',
  '| ' + 'wide '.repeat(60) + '| x |',
  '',
  '```',
  'const line = "' + 'y'.repeat(400) + '"',
  '```',
].join('\n')

export const details: Record<string, Detail[]> = {
  '2026-11': [
    {
      id: prOpen.id,
      kind: 'pr',
      text: 'Adds the **timeline** view.',
      capturedAt: '2026-11-30T15:00:00Z',
    },
    {
      id: reviewComment.id,
      kind: 'review_comment',
      text: 'Rename this variable.',
      capturedAt: '2026-11-30T03:30:00Z',
      path: 'src/app.ts',
      line: 12,
    },
  ],
  '2026-12': [
    {
      id: decemberPr.id,
      kind: 'pr',
      text: 'December description',
      capturedAt: '2026-12-01T13:00:00Z',
    },
    {
      id: hostileRow.id,
      kind: 'issue',
      text: hostile,
      capturedAt: '2026-12-02T13:00:00Z',
    },
    {
      id: longRow.id,
      kind: 'pr',
      text: 'Start of a long description',
      truncated: true,
      capturedAt: '2026-12-03T13:00:00Z',
    },
  ],
}

export const repositories: RepositoryEntry[] = [
  {
    id: 42,
    names: ['example/project'],
    fullName: 'example/project',
    description: 'Timeline project',
    language: 'TypeScript',
    topics: ['timeline', 'vue'],
    stars: 1234,
    collectedAt: '2026-12-20T02:00:00Z',
    url: 'https://github.com/example/project',
  },
  {
    id: 43,
    names: ['example/other'],
    fullName: 'example/other',
    description: 'Other project',
    language: null,
    topics: [],
    stars: 3,
    collectedAt: '2026-12-20T12:00:00Z',
    url: 'https://github.com/example/other',
  },
  { id: 44, names: ['example/unavailable'], unavailable: true },
  {
    id: 46,
    names: ['example/nodesc'],
    fullName: 'example/nodesc',
    description: null,
    language: 'Go',
    topics: [],
    stars: 0,
    collectedAt: '2026-12-20T12:00:00Z',
    url: 'https://github.com/example/nodesc',
  },
]

// Publishes the months with their captured texts and repository information.
export function publishContext(page: Page, changed: ContextData = {}) {
  return fixtureData(page, undefined, months, { details, repositories, ...changed })
}
