import { expect, it } from 'vitest'

import { archiveProject, archivedStar } from '../fixtures/archive-import'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-archive-import-')
const month = '2026-11'
const star = archivedStar()
const lines = (...records: object[]) =>
  records.map((record) => JSON.stringify(record) + '\n').join('')
const broken = lines(star) + '{"truncated"\n'

type Imported = Awaited<
  ReturnType<ReturnType<typeof archiveProject>['importText']>
>['snapshot']
const statusOf = ({ manifest }: Imported) => manifest.months[0].coverage[0].status

it('covers only a part of the month with a sample and all of it with a declared month', async () => {
  const { importText } = archiveProject(temporaryRoot())
  const payload = JSON.stringify({ action: 'started' })
  const text = lines(archivedStar({ created_at: '2026-11-01 03:00:00 UTC', payload }))

  const sample = await importText(text)
  const declared = await importText(text, month)

  expect([statusOf(sample.snapshot), statusOf(declared.snapshot)]).toEqual([
    'partial',
    'consulted',
  ])
  expect(declared.failed).toBe(false)
  const { events } = declared.snapshot
  expect(events.map(({ type, localDate }) => [type, localDate])).toEqual([
    ['star', '2026-11-01'],
  ])
})

it('changes nothing when a declared month is imported again', async () => {
  const { importText } = archiveProject(temporaryRoot())
  const { snapshot } = await importText(lines(star), month)

  const again = await importText(lines(star), month)

  expect(again.snapshot.manifest).toEqual(snapshot.manifest)
})

it('keeps a consulted month after a broken file or a sample', async () => {
  const { store, importText } = archiveProject(temporaryRoot())
  await importText(lines(star), month)

  const failing = await importText(broken, month)
  const { events } = store.validate()
  const sample = await importText(broken)

  expect(failing.failed).toBe(true)
  expect(events).toHaveLength(1)
  expect([statusOf(failing.snapshot), statusOf(sample.snapshot)]).toEqual([
    'consulted',
    'consulted',
  ])
})

it('accepts the login without a number and excludes another person, period or schema', async () => {
  const { importText } = archiveProject(temporaryRoot())
  const actor = { login: 'renanfranca' }
  const record = archivedStar({ actor, repo: { id: '42', name: 'example/project' } })

  const result = await importText(
    JSON.stringify([
      record,
      { ...record, id: '101', actor: { login: 'renanfranca', id: 99 } },
      { ...record, id: '102', created_at: '2026-11-01T02:59:59Z' },
      { ...record, id: '103', version: 2 },
    ]),
    month,
  )

  expect(result.failed).toBe(true)
  expect(result.snapshot.events.map((event) => event.id)).toEqual(['event:100'])
  expect(result.excluded).toBe(3)
})

it('records an empty declared month as consulted', async () => {
  const { importText } = archiveProject(temporaryRoot())

  const { snapshot } = await importText('[]', '2026-10')

  expect(snapshot.manifest.months).toMatchObject([
    { month: '2026-10', count: 0, coverage: [{ status: 'consulted' }] },
  ])
})

it('refuses a malformed list and keeps what was imported before', async () => {
  const { store, importText } = archiveProject(temporaryRoot())
  await importText(lines(star), month)

  await expect(importText('[{"truncated":', '2026-10')).rejects.toThrow('Malformed')

  expect(store.validate().events).toHaveLength(1)
})

it('excludes a removed archive action on replay without another resource detail request', async () => {
  const { store, importText, requests } = archiveProject(temporaryRoot())
  const { snapshot } = await importText(lines(star), month)
  store.remove(snapshot.events[0].id)
  const before = requests().length

  const replay = await importText(lines(star), month)

  expect(replay.snapshot.events).toEqual([])
  expect(replay.failed).toBe(false)
  expect(requests().slice(before)).toEqual(['/users/renanfranca'])
})

const declaredCoverage = {
  source: 'gharchive',
  status: 'partial',
  from: '2026-11-01',
  to: '2026-11-30',
  reasons: ['archive-declared-full', 'unsupported-event'],
}
const settledMonth = [{ from: '2026-11-01', to: '2026-11-30' }]

async function declaredWithUnsupported() {
  const { importText } = archiveProject(temporaryRoot())
  const unsupported = archivedStar({ id: '901', type: 'UnsupportedEvent' })
  const declared = await importText(lines(star, unsupported), month)
  return { importText, declared }
}

it('settles a declared month and says what the archive could not tell', async () => {
  const { declared } = await declaredWithUnsupported()

  expect(declared.failed).toBe(false)
  const { months, collector } = declared.snapshot.manifest
  expect(months[0].coverage[0]).toEqual(declaredCoverage)
  expect(collector.settled.gharchive).toEqual(settledMonth)
})

it('keeps a declared month when later samples succeed or fail', async () => {
  const { importText } = await declaredWithUnsupported()

  const sampled = await importText(lines(star))
  const failed = await importText(broken)

  expect(sampled.snapshot.manifest.months[0].coverage).toContainEqual(declaredCoverage)
  expect(failed.failed).toBe(true)
  const { events, manifest } = failed.snapshot
  expect(manifest.months[0].coverage).toContainEqual(declaredCoverage)
  const reasons = manifest.months[0].coverage.flatMap((coverage) => coverage.reasons)
  expect(reasons).toContain('archive-invalid-record')
  expect(events.map((row) => row.id)).toEqual(['event:100'])
  expect(manifest.collector.settled.gharchive).toEqual(settledMonth)
})
