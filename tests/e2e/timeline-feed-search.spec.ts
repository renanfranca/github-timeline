import { expect, test } from '@playwright/test'
import { fixtureData, monthlyRequests } from '../fixtures/browser-data'
import { opening } from '../fixtures/activity'
import { monthRows } from './support/feed-rows'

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
