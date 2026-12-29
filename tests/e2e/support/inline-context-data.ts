import type { Page } from '@playwright/test'
import { opening } from '../../fixtures/activity'
import type { TimelineEvent } from '../../../src/timeline/events'

export const row = (overrides: Partial<TimelineEvent>) =>
  opening(overrides as Partial<TimelineEvent>)

export const prOpen = row({
  id: 'repo:42:pr_opened:7',
  subject: 'Add timeline',
  timestamp: '2026-11-30T12:00:00Z',
  localDate: '2026-11-30',
})

export const pushRow = row({
  id: 'event:500',
  type: 'push',
  resource: { ref: 'refs/heads/main' },
  subject: 'refs/heads/main',
  url: 'https://github.com/example/project',
  timestamp: '2026-11-30T11:00:00Z',
  localDate: '2026-11-30',
} as Partial<TimelineEvent>)

export const foreignMerge = row({
  id: 'repo:42:pr_merged:8',
  type: 'pr_merged',
  resource: { number: 8 },
  subject: 'Merge of a maintainer PR',
  url: 'https://github.com/example/project/pull/8',
  timestamp: '2026-11-30T10:00:00Z',
  localDate: '2026-11-30',
})

export const plainPr = row({
  id: 'repo:42:pr_opened:9',
  resource: { number: 9 },
  subject: 'No captured text',
  url: 'https://github.com/example/project/pull/9',
  timestamp: '2026-11-29T12:00:00Z',
  localDate: '2026-11-29',
})

export const reviewComment = row({
  id: 'repo:43:review_comment:601',
  type: 'review_comment',
  resource: { number: 3, id: 601 },
  repository: { id: 43, name: 'example/other' },
  url: 'https://github.com/example/other/pull/3#discussion_r601',
  subject: 'Review thread',
  timestamp: '2026-11-29T10:00:00Z',
  localDate: '2026-11-29',
} as Partial<TimelineEvent>)

export const decemberPr = row({
  id: 'repo:44:pr_opened:1',
  resource: { number: 1 },
  repository: { id: 44, name: 'example/unavailable' },
  url: 'https://github.com/example/unavailable/pull/1',
  subject: 'December change',
  timestamp: '2026-12-01T12:00:00Z',
  localDate: '2026-12-01',
})

export const hostileRow = row({
  id: 'repo:45:issue_opened:2',
  type: 'issue_opened',
  resource: { number: 2 },
  repository: { id: 45, name: 'example/nometa' },
  url: 'https://github.com/example/nometa/issues/2',
  subject: 'Hostile text',
  timestamp: '2026-12-02T12:00:00Z',
  localDate: '2026-12-02',
})

export const longRow = row({
  id: 'repo:46:pr_opened:5',
  resource: { number: 5 },
  repository: { id: 46, name: 'example/nodesc' },
  url: 'https://github.com/example/nodesc/pull/5',
  subject: 'Long text',
  timestamp: '2026-12-03T12:00:00Z',
  localDate: '2026-12-03',
})

export const months = {
  '2026-12': [longRow, hostileRow, decemberPr],
  '2026-11': [prOpen, pushRow, foreignMerge, plainPr, reviewComment],
}

export const rowOf = (page: Page, subject: string) =>
  page
    .locator('.event-row')
    .filter({ has: page.getByRole('link', { name: subject, exact: true }) })
