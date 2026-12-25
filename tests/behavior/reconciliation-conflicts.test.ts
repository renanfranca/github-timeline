import { expect, it } from 'vitest'
import { reconcile } from '../../src/timeline/reconcile'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'

const named = opening({ id: 'repo:example/project:pr_opened:7', repository: { name: 'example/project' } })
const inOtherRepository = (overrides: Partial<TimelineEvent> = {}) => opening({
  id: 'repo:43:pr_opened:7', repository: { id: 43, name: 'example/project' }, sourceRefs: [{ source: 'rest-events', id: '901' }], ...overrides,
})

it('reports an official id cited by actions of different types as a conflict', () => {
  const opened = opening({ sourceRefs: [{ source: 'gharchive', id: '100' }] })
  const issue = opening({ id: 'repo:42:issue_opened:7', type: 'issue_opened', url: 'https://github.com/example/project/issues/7', sourceRefs: [{ source: 'rest-events', id: '100' }] })

  expect(reconcile([opened], [issue]).conflicts).toEqual([issue.id])
})

it('assigns a named action to the only numeric repository where the same action happened', () => {
  const result = reconcile([opening(), inOtherRepository({ timestamp: '2026-11-30T12:10:00Z' })], [named])

  expect(result.conflicts).toEqual([])
  expect(result.events.map(event => event.id).sort()).toEqual(['repo:42:pr_opened:7', 'repo:43:pr_opened:7'])
})

it('reports a stored named action that fits two numeric repositories once and keeps it', () => {
  const result = reconcile([opening(), inOtherRepository(), named], [])

  expect(result.conflicts).toEqual([named.id])
  expect(result.events).toHaveLength(3)
})

it('keeps a stored action that conflicts with other stored actions', () => {
  const release = (id: string, sourceRefs: TimelineEvent['sourceRefs']) => opening({ type: 'release', id, resource: { id: 22, tag: 'v1' }, sourceRefs })
  const citing = release('event:202', [{ source: 'gharchive', id: '200' }, { source: 'gharchive', id: '201' }])

  const result = reconcile([release('event:200', [{ source: 'rest-events', id: '200' }]), release('event:201', [{ source: 'rest-events', id: '201' }]), citing], [])

  expect(result.events.map(event => event.id)).toEqual(['event:200', 'event:201', 'event:202'])
  expect(result.conflicts).toEqual([citing.id])
})
