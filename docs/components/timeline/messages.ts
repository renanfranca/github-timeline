import type { DetailKind } from '../../../src/timeline/dataset'
import type { EventType } from '../../../src/timeline/events'
import type { ActivityFilter } from '../../../src/timeline/filters'

import coverageReasons from './coverage-reasons.json'
import messagesEn from './messages-en.json'
import messagesPt from './messages-pt.json'

export const activityGroups = [
  [
    { id: 'overview', values: ['', 'all'] },
    {
      id: 'pullRequests',
      values: [
        'pr_opened',
        'pr_merged',
        'pr_merged_by_me',
        'pr_accepted',
        'pr_closed',
        'pr_reopened',
      ],
    },
    {
      id: 'reviews',
      values: [
        'review',
        'review_comment',
        'review_approved',
        'review_changes_requested',
        'review_commented',
        'review_dismissed',
      ],
    },
  ],
  [
    {
      id: 'issues',
      values: ['issue_opened', 'issue_closed', 'issue_reopened', 'issue_comment'],
    },
    { id: 'commits', values: ['commit', 'push', 'release'] },
    {
      id: 'refs',
      values: [
        'ref_created',
        'ref_deleted',
        'repository_created',
        'repository_deleted',
        'branch_created',
        'branch_deleted',
        'tag_created',
        'tag_deleted',
      ],
    },
    { id: 'social', values: ['star', 'fork'] },
  ],
] as const satisfies readonly (readonly {
  id: string
  values: readonly (ActivityFilter | '')[]
}[])[]

type GroupId = (typeof activityGroups)[number][number]['id']

type LocaleMessages = typeof messagesEn & {
  actions: Record<EventType, string>
  activity: Record<ActivityFilter | '', string>
  groups: Record<GroupId, string>
  detailKinds: Record<DetailKind, string>
}

export const messages = {
  en: messagesEn satisfies LocaleMessages,
  pt: messagesPt satisfies LocaleMessages,
}
export type Locale = keyof typeof messages

const reasons: Record<string, string[]> = coverageReasons
const sourceLabels: Record<string, string> = {
  'rest-events': 'REST Events',
  'rest-search': 'REST Search',
  gharchive: 'GH Archive',
}

export function coverageReason(reason: string, locale: Locale): string {
  return (
    reasons[reason]?.[locale === 'pt' ? 1 : 0] ??
    (locale === 'pt'
      ? 'Limitação adicional registrada.'
      : 'Additional recorded limitation.')
  )
}

export function sourceLabel(source: string): string {
  return sourceLabels[source] ?? source
}

export function civilDate(timestamp: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === 'pt' ? 'pt-BR' : 'en', {
    dateStyle: 'medium',
    timeZone: 'America/Sao_Paulo',
  }).format(new Date(timestamp))
}

export function formatCount(value: number, locale: Locale): string {
  return new Intl.NumberFormat(locale === 'pt' ? 'pt-BR' : 'en').format(value)
}
