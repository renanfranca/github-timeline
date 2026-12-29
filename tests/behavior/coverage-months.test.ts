import { expect, it } from 'vitest'

import { opening } from '../fixtures/activity'
import { coverageOf } from '../fixtures/coverage-rows'
import { initializedStore } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-coverage-months-')

it('divides a consultation among the months it covers', () => {
  const store = initializedStore(temporaryRoot())
  const range = { from: '2026-10-20', to: '2026-12-10' }

  const { manifest } = store.update({
    coverage: [{ ...coverageOf(['S', '01-30', 'ok']), ...range }],
  })

  const months = manifest.months.flatMap((month) => month.coverage)
  expect(months.map(({ from, to }) => [from, to])).toEqual([
    ['2026-12-01', '2026-12-10'],
    ['2026-11-01', '2026-11-30'],
    ['2026-10-20', '2026-10-31'],
  ])
})

it('adds an identity conflict to the other reasons in a stable order', () => {
  const store = initializedStore(temporaryRoot())
  const contested = [42, 43].map((id) =>
    opening({
      id: `repo:${id}:pr_opened:7`,
      repository: { id, name: 'example/project' },
      sourceRefs: [{ source: 'gharchive', id: String(id) }],
    }),
  )
  const unnamed = opening({
    id: 'repo:example/project:pr_opened:7',
    repository: { name: 'example/project' },
  })
  store.update({ events: [unnamed] })
  store.remove(unnamed.id)

  const { manifest } = store.update({
    events: contested,
    coverage: [
      coverageOf(['A', '01-30', 'ok', 'zip-reason']),
      coverageOf(['S', '01-30', 'ok']),
    ],
  })

  expect(
    manifest.months[0].coverage.map(({ status, reasons }) => [status, reasons]),
  ).toEqual([
    ['partial', ['identity-conflict', 'zip-reason']],
    ['consulted', []],
  ])
})

const december = opening({
  id: 'repo:42:pr_opened:8',
  resource: { number: 8 },
  timestamp: '2026-12-01T12:00:00Z',
  localDate: '2026-12-01',
  url: 'https://github.com/example/project/pull/8',
  sourceRefs: [{ source: 'rest-search', id: 'pr:8:opened' }],
})

it('keeps the month of a removed action, and forgets a month its action left', () => {
  const store = initializedStore(temporaryRoot())
  store.update({ events: [opening(), december] })
  const months = (): [string, number][] =>
    store.read().manifest.months.map(({ month, count }) => [month, count])

  store.remove(december.id)
  store.update({ events: [opening({ subject: 'Changed' })] })
  const removed = months()
  store.update({
    events: [opening({ timestamp: '2026-10-05T12:00:00Z', localDate: '2026-10-05' })],
  })

  expect(removed).toEqual([
    ['2026-12', 0],
    ['2026-11', 1],
  ])
  expect(months()).toEqual([
    ['2026-12', 0],
    ['2026-10', 1],
  ])
})

it('forgets a month its action left while another action is removed', () => {
  const store = initializedStore(temporaryRoot())
  store.update({ events: [opening(), december] })
  const moved = opening({ timestamp: '2026-10-05T12:00:00Z', localDate: '2026-10-05' })

  const { manifest } = store.update({ events: [moved], removeId: december.id })

  expect(manifest.months.map(({ month }) => month)).toEqual(['2026-12', '2026-10'])
})
