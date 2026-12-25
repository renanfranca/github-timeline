import type { Page } from '@playwright/test'
import { opening } from '../../fixtures/activity'
import type { TimelineEvent } from '../../../src/timeline/events'
import type { Detail, RepositoryEntry } from '../../../src/timeline/dataset'

export const row = (overrides: Partial<TimelineEvent>) => opening(overrides as Partial<TimelineEvent>)
export const prOpen = row({ id: 'repo:42:pr_opened:7', subject: 'Add timeline', timestamp: '2026-11-30T12:00:00Z', localDate: '2026-11-30' })
export const pushRow = row({ id: 'event:500', type: 'push', resource: { ref: 'refs/heads/main' }, subject: 'refs/heads/main', url: 'https://github.com/example/project', timestamp: '2026-11-30T11:00:00Z', localDate: '2026-11-30' } as Partial<TimelineEvent>)
export const foreignMerge = row({ id: 'repo:42:pr_merged:8', type: 'pr_merged', resource: { number: 8 }, subject: 'Merge of a maintainer PR', url: 'https://github.com/example/project/pull/8', timestamp: '2026-11-30T10:00:00Z', localDate: '2026-11-30' })
export const plainPr = row({ id: 'repo:42:pr_opened:9', resource: { number: 9 }, subject: 'No captured text', url: 'https://github.com/example/project/pull/9', timestamp: '2026-11-29T12:00:00Z', localDate: '2026-11-29' })
export const reviewComment = row({ id: 'repo:43:review_comment:601', type: 'review_comment', resource: { number: 3, id: 601 }, repository: { id: 43, name: 'example/other' }, url: 'https://github.com/example/other/pull/3#discussion_r601', subject: 'Review thread', timestamp: '2026-11-29T10:00:00Z', localDate: '2026-11-29' } as Partial<TimelineEvent>)
export const decemberPr = row({ id: 'repo:44:pr_opened:1', resource: { number: 1 }, repository: { id: 44, name: 'example/unavailable' }, url: 'https://github.com/example/unavailable/pull/1', subject: 'December change', timestamp: '2026-12-01T12:00:00Z', localDate: '2026-12-01' })
export const hostileRow = row({ id: 'repo:45:issue_opened:2', type: 'issue_opened', resource: { number: 2 }, repository: { id: 45, name: 'example/nometa' }, url: 'https://github.com/example/nometa/issues/2', subject: 'Hostile text', timestamp: '2026-12-02T12:00:00Z', localDate: '2026-12-02' })
export const longRow = row({ id: 'repo:46:pr_opened:5', resource: { number: 5 }, repository: { id: 46, name: 'example/nodesc' }, url: 'https://github.com/example/nodesc/pull/5', subject: 'Long text', timestamp: '2026-12-03T12:00:00Z', localDate: '2026-12-03' })

export const hostile = [
  '<script>window.hacked = true</script>', '', '<img src="https://example.com/x.png" onerror="window.hacked = true">', '',
  '![diagram](https://example.com/diagram.png)', '', '[safe](https://example.com/safe) [bad](javascript:window.hacked=true) [plain](http://example.com)', '',
  '| column | other |', '| ------ | ----- |', '| ' + 'wide '.repeat(60) + '| x |', '', '```', 'const line = "' + 'y'.repeat(400) + '"', '```',
].join('\n')
export const details: Record<string, Detail[]> = {
  '2026-11': [
    { id: prOpen.id, kind: 'pr', text: 'Adds the **timeline** view.', capturedAt: '2026-11-30T15:00:00Z' },
    { id: reviewComment.id, kind: 'review_comment', text: 'Rename this variable.', capturedAt: '2026-11-30T03:30:00Z', path: 'src/app.ts', line: 12 },
  ],
  '2026-12': [
    { id: decemberPr.id, kind: 'pr', text: 'December description', capturedAt: '2026-12-01T13:00:00Z' },
    { id: hostileRow.id, kind: 'issue', text: hostile, capturedAt: '2026-12-02T13:00:00Z' },
    { id: longRow.id, kind: 'pr', text: 'Start of a long description', truncated: true, capturedAt: '2026-12-03T13:00:00Z' },
  ],
}
export const repositories: RepositoryEntry[] = [
  { id: 42, names: ['example/project'], fullName: 'example/project', description: 'Timeline project', language: 'TypeScript', topics: ['timeline', 'vue'], stars: 1234, collectedAt: '2026-12-20T02:00:00Z', url: 'https://github.com/example/project' },
  { id: 43, names: ['example/other'], fullName: 'example/other', description: 'Other project', language: null, topics: [], stars: 3, collectedAt: '2026-12-20T12:00:00Z', url: 'https://github.com/example/other' },
  { id: 44, names: ['example/unavailable'], unavailable: true },
  { id: 46, names: ['example/nodesc'], fullName: 'example/nodesc', description: null, language: 'Go', topics: [], stars: 0, collectedAt: '2026-12-20T12:00:00Z', url: 'https://github.com/example/nodesc' },
]
export const months = { '2026-12': [longRow, hostileRow, decemberPr], '2026-11': [prOpen, pushRow, foreignMerge, plainPr, reviewComment] }

export function dataRequests(page: Page) {
  const requests: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.includes('/data/')) requests.push(path.split('/data/')[1])
  })
  return requests
}
export const rowOf = (page: Page, subject: string) => page.locator('.event-row').filter({ has: page.getByRole('link', { name: subject, exact: true }) })
