import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'
import { createHash } from 'node:crypto'
import { opening } from '../fixtures/activity'

function monthRows(month: string, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const number = String(index + 1).padStart(3, '0')
    const resourceNumber = Number(month.slice(5)) * 1000 + index + 1
    return opening({
      id: month + '-' + number, subject: month + ' activity ' + number,
      timestamp: month + '-15T12:00:00Z', localDate: month + '-15',
      url: 'https://github.com/example/project/pull/' + resourceNumber,
      resource: { number: resourceNumber },
    })
  })
}

function monthlyRequests(page: Page) {
  const requests: string[] = []
  page.on('request', request => {
    if (/\/data\/\d{4}\//.test(request.url())) requests.push(new URL(request.url()).pathname.split('/data/')[1])
  })
  return requests
}

test('automatically appends bounded batches, consuming cached rows before older months', async ({ page }) => {
  const december = monthRows('2026-12', 65)
  const november = monthRows('2026-11', 8)
  await fixtureData(page, undefined, { '2026-11': november, '2026-12': [...december, opening({ id: 'star', type: 'star', resource: {}, timestamp: '2026-12-14T12:00:00Z', localDate: '2026-12-14', subject: 'Hidden star' })] })
  const requests = monthlyRequests(page)
  const rows = page.locator('.timeline-day li')
  const subjects = rows.locator('a:last-child')

  await page.goto('./')
  await expect(rows).toHaveCount(30)
  expect(requests).toEqual(['2026/2026-12.json'])
  await expect(subjects).toHaveText(december.slice(0, 30).map(row => row.subject))
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await expect(rows).toHaveCount(60)
  expect(requests).toEqual(['2026/2026-12.json'])
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await expect(rows).toHaveCount(73)
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  await expect(subjects).toHaveText([...december, ...november].map(row => row.subject))
  expect(await subjects.evaluateAll(links => links.map(link => link.getAttribute('href')))).toEqual([...december, ...november].map(row => row.url))
  await expect(page.locator('.timeline-day h2')).toHaveCount(2)
  await expect(page.getByText('End of available results.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0)
  expect(new URL(page.url()).search).toBe('')
})

test('automatically continues after a rapid second scroll between rendered batches', async ({ page }) => {
  const december = monthRows('2026-12', 65)
  const november = monthRows('2026-11', 8)
  await fixtureData(page, undefined, { '2026-11': november, '2026-12': [...december, opening({ id: 'star', type: 'star', resource: {}, timestamp: '2026-12-14T12:00:00Z', localDate: '2026-12-14', subject: 'Hidden star' })] })
  const requests = monthlyRequests(page)
  const rows = page.locator('.timeline-day li')
  const subjects = rows.locator('a:last-child')

  await page.goto('./')
  await expect(rows).toHaveCount(30)
  expect(requests).toEqual(['2026/2026-12.json'])
  await expect(subjects).toHaveText(december.slice(0, 30).map(row => row.subject))
  const rapidScroll = await page.evaluate(() => new Promise<{ rows: number; moved: boolean }>(resolve => {
    const feed = document.querySelector('.timeline')!
    const observer = new MutationObserver(() => {
      const count = feed.querySelectorAll('.timeline-day li').length
      if (count !== 60) return
      observer.disconnect()
      queueMicrotask(() => queueMicrotask(() => {
        const before = window.scrollY
        window.scrollTo(0, document.body.scrollHeight)
        resolve({ rows: count, moved: window.scrollY > before })
      }))
    })
    observer.observe(feed, { childList: true, subtree: true })
    window.scrollTo(0, document.body.scrollHeight)
  }))
  expect(rapidScroll).toEqual({ rows: 60, moved: true })
  await expect(rows).toHaveCount(73)
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  await expect(subjects).toHaveText([...december, ...november].map(row => row.subject))
  expect(await subjects.evaluateAll(links => links.map(link => link.getAttribute('href')))).toEqual([...december, ...november].map(row => row.url))
  await expect(page.locator('.timeline-day h2')).toHaveCount(2)
  await expect(page.getByText('End of available results.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0)
  expect(new URL(page.url()).search).toBe('')
})

for (const locale of ['en', 'pt'] as const) {
  const pt = locale === 'pt'
  const route = pt ? 'pt/' : './'
  const search = pt ? 'Buscar títulos' : 'Search titles'
  const searchButton = pt ? 'Buscar' : 'Search'
  const end = pt ? 'Fim dos resultados disponíveis.' : 'End of available results.'
  const empty = pt ? 'Nenhuma atividade corresponde aos filtros nos dados publicados.' : 'No matching activity in the published data.'

  test(`historical search skips nonmatching and unavailable months in ${locale}`, async ({ page }) => {
    const older = opening({ id: 'older', localDate: '2026-09-15', timestamp: '2026-09-15T12:00:00Z', subject: 'Needle contribution' })
    const star = opening({ id: 'star', type: 'star', resource: {}, subject: 'Needle star' })
    const fork = opening({ id: 'fork', type: 'fork', resource: { fork: { name: 'renanfranca/project' } }, url: 'https://github.com/renanfranca/project', subject: 'Needle fork' })
    await fixtureData(page, undefined, { '2026-09': [older], '2026-12': monthRows('2026-12', 1), '2026-11': [fork, star] })
    const requests = monthlyRequests(page)
    let release!: () => void
    let started!: () => void
    const delayed = new Promise<void>(resolve => { release = resolve })
    const requested = new Promise<void>(resolve => { started = resolve })
    await page.route('**/data/2026/2026-09.json', async route => {
      started()
      await delayed
      await route.fallback()
    })

    await page.goto(route + '?q=needle')
    await requested
    await expect(page.getByText(pt ? 'Carregando atividades…' : 'Loading activity…')).toBeVisible()
    await expect(page.getByText(empty)).toHaveCount(0)
    expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json', '2026/2026-09.json'])
    release()
    await expect(page.getByRole('link', { name: older.subject })).toBeVisible()
    await expect(page.getByText(end)).toBeVisible()
    await expect(page.getByRole('link', { name: star.subject })).toHaveCount(0)
    await page.getByLabel(search).fill('nonexistent')
    expect(new URL(page.url()).search).toBe('?q=needle')
    expect(requests).toHaveLength(3)
    await expect(page.getByRole('link', { name: older.subject })).toBeVisible()
    await page.getByLabel(search).press('Enter')
    await expect(page.getByText(empty)).toBeVisible()
    await expect(page.getByText(end)).toBeVisible()
    expect(requests).toHaveLength(6)
    await expect(page.getByText(pt ? 'A cobertura das fontes está incompleta.' : 'Source coverage is incomplete.')).toBeVisible()
    await page.getByLabel(search).fill('needle')
    await page.getByRole('button', { name: pt ? 'Filtros' : 'Filters', exact: true }).click()
    await page.getByLabel(pt ? 'Tipo de atividade' : 'Activity type', { exact: true }).click()
    await page.getByRole('radio', { name: 'Star', exact: true }).check()
    await page.getByRole('button', { name: searchButton, exact: true }).click()
    await expect(page.getByRole('link', { name: star.subject })).toBeVisible()
    await expect(page.getByRole('link', { name: older.subject })).toHaveCount(0)
    expect(new URL(page.url()).search).toBe('?type=star&q=needle')
  })

  test(`keyboard loading and automatic demand share the displayed prefix in ${locale}`, async ({ page }) => {
    const december = monthRows('2026-12', 32)
    const november = monthRows('2026-11', 32)
    await fixtureData(page, undefined, { '2026-12': december, '2026-11': november })
    const requests = monthlyRequests(page)
    const more = page.getByRole('button', { name: pt ? 'Carregar mais' : 'Load more', exact: true })
    const rows = page.locator('.event-row a')
    await page.goto(route)
    await expect(rows).toHaveCount(30)
    await more.evaluate(button => (button as HTMLElement).focus({ preventScroll: true }))
    const before = await page.evaluate(() => window.scrollY)
    await page.keyboard.press('Enter')
    await expect(rows).toHaveCount(60)
    await expect(more).toBeFocused()
    expect(await page.evaluate(() => window.scrollY)).toBe(before)
    expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await page.keyboard.press('Enter')
    await expect(rows).toHaveCount(64)
    await expect(rows).toHaveText([...december, ...november].map(row => row.subject))
    await expect(more).toBeFocused()
    await expect(more).toHaveAttribute('aria-disabled', 'true')
    await expect(page.getByText(end)).toBeVisible()
    expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  })
}

test('retry reconciles changed manifest data before appending and reuses the verified prefix', async ({ page }) => {
  const december = monthRows('2026-12', 30)
  const november = monthRows('2026-11', 5)
  const files = await fixtureData(page, undefined, { '2026-12': december, '2026-11': november })
  const requests = monthlyRequests(page)
  await page.route('**/data/2026/2026-11.json', route => route.fulfill({ status: 404 }))
  await page.goto('./')
  const rows = page.locator('.event-row a')
  await expect(rows).toHaveCount(30)
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await expect(page.getByText('Could not load all requested data.')).toBeVisible()
  await expect(rows).toHaveText(december.map(row => row.subject))
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])

  const updated = december.slice(1)
  const content = JSON.stringify({ version: 2, month: '2026-12', events: updated })
  const manifest = JSON.parse(files.get('manifest.json')!)
  manifest.months[0] = { ...manifest.months[0], count: updated.length, digest: createHash('sha256').update(content).digest('hex') }
  files.set('manifest.json', JSON.stringify(manifest))
  files.set('2026/2026-12.json', content)
  await page.unroute('**/data/2026/2026-11.json')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(rows).toHaveText([...updated, ...november].map(row => row.subject))
  await expect(page.getByText('End of available results.')).toBeVisible()
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json', '2026/2026-12.json', '2026/2026-11.json'])
})

test('default feed finds older contributions when newest month contains only excluded actions', async ({ page }) => {
  const star = opening({ id: 'star', type: 'star', resource: {}, localDate: '2026-12-01', timestamp: '2026-12-01T12:00:00Z', subject: 'Star only' })
  const november = monthRows('2026-11', 1)
  await fixtureData(page, undefined, { '2026-12': [star], '2026-11': november })
  const requests = monthlyRequests(page)
  await page.goto('./')
  await expect(page.locator('.event-row a')).toHaveText(november.map(row => row.subject))
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  await expect(page.getByText('End of available results.')).toBeVisible()
})

test('an older in-flight batch cannot add rows or errors after a new search', async ({ page }) => {
  const december = monthRows('2026-12', 30)
  const november = monthRows('2026-11', 2)
  await fixtureData(page, undefined, { '2026-12': december, '2026-11': november })
  let started!: () => void
  let release!: () => void
  let finished!: () => void
  const requested = new Promise<void>(resolve => { started = resolve })
  const delayed = new Promise<void>(resolve => { release = resolve })
  const settled = new Promise<void>(resolve => { finished = resolve })
  await page.route('**/data/2026/2026-11.json', async route => {
    started()
    await delayed
    await route.fallback().catch(() => {})
    finished()
  })
  await page.goto('./')
  await expect(page.locator('.event-row a')).toHaveCount(30)
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await requested
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await page.getByLabel('Period').selectOption('month')
  await page.getByLabel('Month', { exact: true }).fill('2026-12')
  await page.getByLabel('Search titles').fill('activity 001')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByText('End of available results.')).toBeVisible()
  release()
  await settled
  await expect(page.locator('.event-row a')).toHaveText([december[0].subject])
  await expect(page.getByText('Could not load all requested data.')).toHaveCount(0)
  await expect(page.getByText('Loading activity…')).toHaveCount(0)
})

test('near-end and keyboard demand cannot repeat an outstanding monthly request', async ({ page }) => {
  const december = monthRows('2026-12', 30)
  const november = monthRows('2026-11', 31)
  await fixtureData(page, undefined, { '2026-12': december, '2026-11': november })
  const requests = monthlyRequests(page)
  let release!: () => void
  let started!: () => void
  const delayed = new Promise<void>(resolve => { release = resolve })
  const requested = new Promise<void>(resolve => { started = resolve })
  await page.route('**/data/2026/2026-11.json', async route => {
    started()
    await delayed
    await route.fallback()
  })
  await page.goto('./')
  const more = page.getByRole('button', { name: 'Load more' })
  await expect(page.locator('.event-row')).toHaveCount(30)
  await more.evaluate(button => (button as HTMLElement).focus({ preventScroll: true }))
  await page.keyboard.press('Enter')
  await requested
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await page.keyboard.press('Enter')
  await expect(more).toHaveAttribute('aria-disabled', 'true')
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  release()
  await expect(page.locator('.event-row')).toHaveCount(60)
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await expect(page.locator('.event-row a')).toHaveText([...december, ...november].map(row => row.subject))
  await expect(page.getByText('End of available results.')).toBeVisible()
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
})

test('continues automatic loading when the next batch still fits inside a tall viewport', async ({ page }) => {
  const december = monthRows('2026-12', 65)
  const november = monthRows('2026-11', 8)
  await page.setViewportSize({ width: 1280, height: 6500 })
  await fixtureData(page, undefined, { '2026-12': december, '2026-11': november })
  const requests = monthlyRequests(page)
  await page.goto('./')
  await expect(page.locator('.event-row a')).toHaveText([...december, ...november].map(row => row.subject))
  await expect(page.getByText('End of available results.')).toBeVisible()
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
})
