import { expect, test } from '@playwright/test'
import { opening } from '../fixtures/activity'
import { fixtureData } from '../fixtures/browser-data'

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

test('a delayed older response cannot replace a new selection and invalid periods are actionable', async ({ page }) => {
  await fixtureData(page)
  await page.goto('./?month=2026-12')
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  let started!: () => void
  const requested = new Promise<void>(resolve => { started = resolve })
  let settled!: () => void
  const completed = new Promise<void>(resolve => { settled = resolve })
  let release!: () => void
  const delayed = new Promise<void>(resolve => { release = resolve })
  await page.route('**/data/2026/2026-11.json', async route => {
    started()
    await delayed
    await route.fallback().catch(() => {})
    settled()
  })
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await page.getByLabel('Month', { exact: true }).fill('2026-11')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await requested
  await expect(page).toHaveURL(/month=2026-11/)
  await page.goBack()
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  release()
  await completed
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
  await expect(page.getByText('A cobertura das fontes está incompleta.')).toBeVisible()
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

test('manifest failure is recoverable and an empty published history has usable controls', async ({ page }) => {
  await fixtureData(page, undefined, {})
  await page.route('**/data/manifest.json', route => route.fulfill({ status: 404 }))
  await page.goto('pt/')
  await expect(page.getByText('Não foi possível carregar todos os dados solicitados.')).toBeVisible()
  await expect(page.getByLabel('Buscar títulos')).toBeVisible()
  await expect(page.getByText('Fim dos resultados disponíveis.')).toHaveCount(0)
  await page.unroute('**/data/manifest.json')
  await page.getByRole('button', { name: 'Tentar novamente' }).click()
  await expect(page.getByText('Nenhuma cobertura de fonte registrada.')).toBeVisible()
  await expect(page.getByText('Fim dos resultados disponíveis.')).toBeVisible()
  await page.getByLabel('Buscar títulos').fill('seed')
  await page.getByRole('button', { name: 'Buscar', exact: true }).click()
  await expect(page.getByText('Nenhuma atividade corresponde aos filtros nos dados publicados.')).toBeVisible()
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

for (const locale of ['en', 'pt'] as const) {
  for (const moveFocus of [false, true]) {
    test(`keyboard retry preserves recovery focus in ${locale} (move focus: ${moveFocus})`, async ({ page }) => {
      const pt = locale === 'pt'
      const december = Array.from({ length: 30 }, (_, index) => opening({
        id: 'december-' + String(index).padStart(2, '0'),
        subject: 'December contribution ' + index,
        localDate: '2026-12-15', timestamp: '2026-12-15T12:00:00Z',
      }))
      const november = opening({ id: 'november', subject: 'Older contribution' })
      await fixtureData(page, undefined, { '2026-12': december, '2026-11': [november] })
      let attempts = 0
      let release!: () => void
      let started!: () => void
      const delayed = new Promise<void>(resolve => { release = resolve })
      const requested = new Promise<void>(resolve => { started = resolve })
      await page.route('**/data/2026/2026-11.json', async route => {
        attempts++
        if (attempts === 2) {
          started()
          await delayed
        }
        if (attempts <= 2) await route.fulfill({ status: 404 })
        else await route.fallback()
      })
      const recovery = page.getByRole('button', { name: pt ? 'Tentar novamente' : 'Retry' })
      const rows = page.locator('.event-row a')
      const subjects = december.map(row => row.subject)
      await page.goto(pt ? 'pt/' : './')
      await expect(rows).toHaveCount(30)
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
      await expect(recovery).toBeVisible()
      await recovery.focus()
      const before = await page.evaluate(() => window.scrollY)
      await page.keyboard.press('Enter')
      await requested
      await expect(recovery).toBeFocused()
      await expect(recovery).toBeDisabled()
      await expect(page.getByRole('status').filter({ hasText: pt ? 'Carregando atividades…' : 'Loading activity…' })).toBeVisible()
      await page.keyboard.press('Enter')
      await expect(rows).toHaveText(subjects)
      expect(attempts).toBe(2)
      expect(await page.evaluate(() => window.scrollY)).toBe(before)
      release()
      await expect(recovery).toBeEnabled()
      await expect(recovery).toBeFocused()
      await expect(rows).toHaveText(subjects)
      expect(await page.evaluate(() => window.scrollY)).toBe(before)
      await expect(page.getByText(pt ? 'Fim dos resultados disponíveis.' : 'End of available results.')).toHaveCount(0)

      const search = page.getByLabel(pt ? 'Buscar títulos' : 'Search titles')
      let finish!: () => void
      let thirdStarted!: () => void
      const success = new Promise<void>(resolve => { finish = resolve })
      const thirdRequested = new Promise<void>(resolve => { thirdStarted = resolve })
      await page.unroute('**/data/2026/2026-11.json')
      await page.route('**/data/2026/2026-11.json', async route => {
        attempts++
        thirdStarted()
        await success
        await route.fallback()
      })
      await page.keyboard.press('Enter')
      await thirdRequested
      if (moveFocus) await search.evaluate(input => (input as HTMLElement).focus({ preventScroll: true }))
      finish()
      await expect(rows).toHaveText([...subjects, november.subject])
      await expect(recovery).toHaveCount(0)
      await expect(moveFocus ? search : page.getByRole('link', { name: november.subject })).toBeFocused()
      expect(attempts).toBe(3)
      expect(await page.evaluate(() => window.scrollY)).toBe(before)
    })
  }
}
