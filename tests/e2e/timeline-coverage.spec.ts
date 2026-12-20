import { expect, test } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'

test('long periods load one month at a time and missing months can be retried', async ({ page }) => {
  await fixtureData(page)
  const requests: string[] = []
  page.on('request', request => {
    if (/\/data\/\d{4}\//.test(request.url())) requests.push(new URL(request.url()).pathname.split('/data/')[1])
  })
  await page.goto('./?year=2026')
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  expect(requests).toEqual(['2026/2026-12.json'])
  await expect(page.getByText('Results are incomplete.')).toBeVisible()
  await page.route('**/data/2026/2026-11.json', route => route.fulfill({ status: 404 }))
  await page.getByRole('button', { name: 'Load older months' }).click()
  await expect(page.getByText('Could not load all requested data.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  await page.unroute('**/data/2026/2026-11.json')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json', '2026/2026-11.json'])
})

test('a delayed older response cannot replace a new selection and invalid periods are actionable', async ({ page }) => {
  await fixtureData(page)
  await page.goto('./?month=2026-12')
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  let release!: () => void
  const delayed = new Promise<void>(resolve => { release = resolve })
  await page.route('**/data/2026/2026-11.json', async route => {
    await delayed
    await route.fallback().catch(() => {})
  })
  await page.getByRole('button', { name: 'Previous' }).click()
  await expect(page).toHaveURL(/month=2026-11/)
  await page.goBack()
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  release()
  await expect(page.getByRole('link', { name: 'Seed opening' })).toHaveCount(0)
  await page.goto('./?date=2026-02-30')
  await expect(page.getByText('Invalid selection. Choose a valid period and filters.')).toBeVisible()
  await page.getByRole('button', { name: 'Reset selection' }).click()
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
})

test('distinguishes consulted empty, unimported and partial data in Portuguese', async ({ page }) => {
  await fixtureData(page)
  await page.goto('pt/?month=2026-10')
  await expect(page.getByText('Nenhum evento registrado nos dados consultados.')).toBeVisible()
  await page.getByText('Cobertura das fontes', { exact: true }).click()
  await expect(page.getByText('2026-10 · Fonte consultada')).toBeVisible()
  await page.goto('pt/?month=2026-09')
  await expect(page.getByText('Nenhuma cobertura de fonte registrada.')).toBeVisible()
  await page.getByText('Cobertura das fontes', { exact: true }).click()
  await expect(page.getByText('2026-09 · Não importado')).toBeVisible()
  await page.goto('pt/?month=2026-12')
  await expect(page.getByText('Os resultados estão incompletos.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
})

test('a mismatched monthly response is rejected until a fresh verified copy is available', async ({ page }) => {
  await fixtureData(page)
  await page.route('**/data/2026/2026-11.json', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ version: 1, month: '2026-11', events: [] }),
  }))
  await page.goto('./?month=2026-11')
  await expect(page.getByText('Could not load all requested data.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Seed opening' })).toHaveCount(0)
  await page.unroute('**/data/2026/2026-11.json')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
})

test('shows a recent synchronization delay without warning about retained historical months', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-23T12:00:00Z'))
  await fixtureData(page)
  await page.goto('./?month=2026-11')
  await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
  await expect(page.getByText('Dataset may be stale')).toHaveCount(0)
  await page.goto('./?month=2026-12')
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  await expect(page.getByText('Recent synchronization may be delayed')).toBeVisible()
})

test('explains hidden and not yet eligible dates, with freshness independent of historical imports', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-20T11:00:00Z'))
  await fixtureData(page, { from: '2026-12-01', through: '2026-12-19', recentThrough: '2026-12-18', lastUpdated: '2026-12-20T10:59:59Z' })
  const requests: string[] = []
  page.on('request', request => { if (/\/data\/\d{4}\//.test(request.url())) requests.push(new URL(request.url()).pathname) })
  await page.goto('./?date=2026-11-30')
  await expect(page.getByText('Earlier dates are hidden by the timeline settings.')).toBeVisible()
  await expect(page.getByText('No source coverage has been recorded.')).toHaveCount(0)
  expect(requests).toEqual([])
  await page.getByRole('link', { name: 'Português', exact: true }).click()
  await expect(page.getByText('Datas anteriores estão ocultas pelas configurações da linha do tempo.')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Datas anteriores estão ocultas pelas configurações da linha do tempo.')).toBeVisible()
  await page.goto('pt/?date=2026-12-20')
  await expect(page.getByText('Datas após o último dia elegível aguardam a próxima coleta.')).toBeVisible()
  expect(requests).toEqual([])
  await page.goto('./?from=2026-11-25&to=2026-12-20')
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  await expect(page.getByText('Recent synchronization may be delayed')).toBeVisible()
  await expect(page.getByText('Recent consultation through 2026-12-18')).toBeVisible()
  expect(requests.every(url => url.endsWith('2026-12.json'))).toBe(true)
  await page.goto('./?date=2026-12-01')
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  await expect(page.getByText('Recent synchronization may be delayed')).toHaveCount(0)
})
