import { expect, test } from '@playwright/test'
import { createHash } from 'node:crypto'
import { fixtureData, monthlyRequests } from '../fixtures/browser-data'
import { monthRows } from './support/feed-rows'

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
