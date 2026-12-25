import { expect, test } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'
import { opening } from '../fixtures/activity'

test('long periods preserve verified matches when an older request fails and retry resumes', async ({ page }) => {
  await fixtureData(page)
  const requests: string[] = []
  page.on('request', request => {
    if (/\/data\/\d{4}\//.test(request.url())) requests.push(new URL(request.url()).pathname.split('/data/')[1])
  })
  await page.route('**/data/2026/2026-11.json', route => route.fulfill({ status: 404 }))
  await page.goto('./?year=2026')
  await expect(page.getByText('Could not load all requested data.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  await expect(page.getByText('Source coverage is incomplete.')).toBeVisible()
  await expect(page.getByText('End of available results.')).toHaveCount(0)
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  await page.unroute('**/data/2026/2026-11.json')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByText('End of available results.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json', '2026/2026-11.json', '2026/2026-10.json'])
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
  await expect(page.getByText('A cobertura das fontes está incompleta.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
})

test('shows a recent synchronization delay without warning about retained historical months', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-23T12:00:00Z'))
  await fixtureData(page)
  await page.goto('./?month=2026-11')
  await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
  await expect(page.getByText('Recent synchronization may be delayed')).toHaveCount(0)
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

test('unrestricted scope clips both monthly requests and boundary rows to the published window', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-23T12:00:00Z'))
  const row = (id: string, date: string) => opening({ id: id.replaceAll(' ', '-'), subject: id, localDate: date, timestamp: date + 'T12:00:00Z' })
  const files = await fixtureData(page, undefined, {
    '2026-10': [row('hidden month', '2026-10-31')],
    '2026-11': [row('visible november', '2026-11-30'), row('hidden day', '2026-11-01')],
    '2026-12': [row('future day', '2026-12-22'), row('visible december', '2026-12-19')],
    '2027-01': [row('future month', '2027-01-01')],
  })
  const manifest = JSON.parse(files.get('manifest.json')!)
  manifest.window = { from: '2026-11-15', through: '2026-12-19' }
  manifest.recentThrough = '2026-12-19'
  files.set('manifest.json', JSON.stringify(manifest))
  const requests: string[] = []
  page.on('request', request => {
    if (/\/data\/\d{4}\//.test(request.url())) requests.push(new URL(request.url()).pathname.split('/data/')[1])
  })

  await page.goto('./')
  await expect(page.locator('.event-row a')).toHaveText(['visible december', 'visible november'])
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  await expect(page.getByText('Earlier dates are hidden by the timeline settings.')).toBeVisible()
  await expect(page.getByText('Recent synchronization may be delayed')).toBeVisible()
  await expect(page.getByText('The published window currently extends through 2026-12-19.')).toBeVisible()
  await page.goto('./?from=2026-11-30&to=2026-12-01')
  await expect(page.locator('.event-row a')).toHaveText(['visible november'])
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json', '2026/2026-12.json', '2026/2026-11.json'])
})
