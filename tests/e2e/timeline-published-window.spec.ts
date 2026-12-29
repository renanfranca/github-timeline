import { expect, test, type Page } from '@playwright/test'
import { fixtureData, monthlyRequests } from '../fixtures/browser-data'
import { opening } from '../fixtures/activity'

async function publishFirstDays(page: Page) {
  await page.clock.setFixedTime(new Date('2026-12-20T11:00:00Z'))
  await fixtureData(page, {
    from: '2026-12-01',
    through: '2026-12-19',
    recentThrough: '2026-12-18',
    lastUpdated: '2026-12-20T10:59:59Z',
  })
  return monthlyRequests(page)
}

test('explains hidden dates in both languages without requesting their month', async ({
  page,
}) => {
  const requests = await publishFirstDays(page)
  const hidden = page.getByText(
    'Datas anteriores estão ocultas pelas configurações da linha do tempo.',
  )

  await page.goto('./?date=2026-11-30')

  await expect(
    page.getByText('Earlier dates are hidden by the timeline settings.'),
  ).toBeVisible()
  await expect(page.getByText('No source coverage has been recorded.')).toHaveCount(0)
  await page.getByRole('link', { name: 'Português', exact: true }).click()
  await expect(hidden).toBeVisible()
  await page.reload()
  await expect(hidden).toBeVisible()
  expect(requests).toEqual([])
})

test('explains dates that are not yet eligible without requesting their month', async ({
  page,
}) => {
  const requests = await publishFirstDays(page)

  await page.goto('pt/?date=2026-12-20')

  await expect(
    page.getByText('Datas após o último dia elegível aguardam a próxima coleta.'),
  ).toBeVisible()
  expect(requests).toEqual([])
})

test('warns about freshness only when the selection reaches the recent dates', async ({
  page,
}) => {
  const requests = await publishFirstDays(page)
  const activity = page.getByRole('link', { name: 'December activity' })
  const delayed = page.getByText('Recent synchronization may be delayed')

  await page.goto('./?from=2026-11-25&to=2026-12-20')

  await expect(activity).toBeVisible()
  await expect(delayed).toBeVisible()
  await expect(page.getByText('Recent consultation through 2026-12-18')).toBeVisible()
  expect(requests).toEqual(['2026/2026-12.json'])
  await page.goto('./?date=2026-12-01')
  await expect(activity).toBeVisible()
  await expect(delayed).toHaveCount(0)
})

async function publishClippedWindow(page: Page) {
  const row = (id: string, date: string) =>
    opening({
      id: id.replaceAll(' ', '-'),
      subject: id,
      localDate: date,
      timestamp: date + 'T12:00:00Z',
    })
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
}

test('unrestricted scope clips both monthly requests and boundary rows to the published window', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-23T12:00:00Z'))
  await publishClippedWindow(page)
  const requests = monthlyRequests(page)

  await page.goto('./')
  await expect(page.locator('.event-row a')).toHaveText([
    'visible december',
    'visible november',
  ])
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  await expect(
    page.getByText('Earlier dates are hidden by the timeline settings.'),
  ).toBeVisible()
  await expect(page.getByText('Recent synchronization may be delayed')).toBeVisible()
  await expect(
    page.getByText('The published window currently extends through 2026-12-19.'),
  ).toBeVisible()
  await page.goto('./?from=2026-11-30&to=2026-12-01')
  await expect(page.locator('.event-row a')).toHaveText(['visible november'])
  expect(requests).toEqual([
    '2026/2026-12.json',
    '2026/2026-11.json',
    '2026/2026-12.json',
    '2026/2026-11.json',
  ])
})
