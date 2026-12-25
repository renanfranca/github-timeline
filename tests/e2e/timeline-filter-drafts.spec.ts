import { expect, test } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'

for (const locale of ['en', 'pt'] as const) {
  test(`optional filters preserve drafts and submit together in ${locale}`, async ({ page }) => {
    const pt = locale === 'pt'
    await fixtureData(page)
    const requests: string[] = []
    page.on('request', request => {
      if (request.url().includes('/data/')) requests.push(new URL(request.url()).pathname)
    })
    await page.goto(pt ? 'pt/' : './')
    await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
    await expect(page.getByText(pt ? 'Fim dos resultados disponíveis.' : 'End of available results.')).toBeVisible()
    const disclosure = page.getByRole('button', { name: pt ? 'Filtros' : 'Filters', exact: true })
    const search = page.getByLabel(pt ? 'Buscar títulos' : 'Search titles')
    const period = page.getByLabel(pt ? 'Período' : 'Period')
    const type = page.getByLabel(pt ? 'Tipo de atividade' : 'Activity type', { exact: true })
    const repo = page.getByLabel(pt ? 'Repositório' : 'Repository', { exact: true })
    const submit = page.getByRole('button', { name: pt ? 'Buscar' : 'Search', exact: true })
    const before = [...requests]

    await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    await expect(period).toBeHidden()
    await expect(type).toBeHidden()
    await expect(repo).toBeHidden()
    await expect(page.locator('.filters button[type=submit]')).toHaveCount(1)
    await expect(submit).toBeVisible()
    await disclosure.focus()
    await page.keyboard.press('Enter')
    await expect(period).toBeVisible()
    await period.selectOption('month')
    await page.getByLabel(pt ? 'Mês' : 'Month', { exact: true }).fill('2026-11')
    await type.click()
    await page.getByRole('radio', { name: pt ? 'Todos os PRs mesclados' : 'All merged PRs', exact: true }).check()
    await repo.fill('example/project')
    await search.fill('seed')
    await disclosure.focus()
    await page.keyboard.press('Space')
    await expect(period).toBeHidden()
    expect(requests).toEqual(before)
    expect(new URL(page.url()).search).toBe('')
    await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(period).toHaveValue('month')
    await expect(type).toContainText(pt ? 'Todos os PRs mesclados' : 'All merged PRs')
    await expect(page.getByRole('radio', { checked: true, includeHidden: true })).toHaveValue('pr_merged')
    await expect(repo).toHaveValue('example/project')
    await expect(search).toHaveValue('seed')
    await search.press('Enter')

    await expect(page.getByRole('link', { name: 'Seed acceptance' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Seed opening' })).toHaveCount(0)
    expect(new URL(page.url()).search).toBe('?month=2026-11&type=pr_merged&repo=example%2Fproject&q=seed')
    expect(requests.slice(before.length).map(path => path.split('/data/')[1])).toEqual(['manifest.json', '2026/2026-11.json'])
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    await expect(disclosure).toContainText('2026-11')
    await expect(disclosure).toContainText(pt ? 'Todos os PRs mesclados' : 'All merged PRs')
    await expect(disclosure).toContainText('example/project')

    const longRepository = 'example/' + 'a'.repeat(242)
    await page.goto((pt ? 'pt/' : './') + '?repo=' + encodeURIComponent(longRepository))
    await expect(disclosure).toContainText(longRepository)
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth))
    await disclosure.click()
    await expect(repo).toHaveValue(longRepository)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth))
  })
}

for (const locale of ['en', 'pt'] as const) {
  test(`submitting a collapsed invalid interval reveals the controls in ${locale}`, async ({ page }) => {
    const pt = locale === 'pt'
    await fixtureData(page)
    const requests: string[] = []
    page.on('request', request => {
      if (request.url().includes('/data/')) requests.push(request.url())
    })
    await page.goto(pt ? 'pt/' : './')
    await expect(page.getByText(pt ? 'Fim dos resultados disponíveis.' : 'End of available results.')).toBeVisible()
    const disclosure = page.getByRole('button', { name: pt ? 'Filtros' : 'Filters', exact: true })
    const period = page.getByLabel(pt ? 'Período' : 'Period')
    const from = page.getByLabel(pt ? 'De' : 'From', { exact: true })
    const to = page.getByLabel(pt ? 'Até' : 'To', { exact: true })
    const search = page.getByLabel(pt ? 'Buscar títulos' : 'Search titles')
    const submit = page.getByRole('button', { name: pt ? 'Buscar' : 'Search', exact: true })
    const error = page.getByText(pt ? 'Seleção inválida. Escolha um período e filtros válidos.' : 'Invalid selection. Choose a valid period and filters.')
    const before = [...requests]

    await disclosure.click()
    await period.selectOption('interval')
    await from.fill('2026-11-01')
    await disclosure.click()
    await expect(to).toBeHidden()
    await search.press('Enter')

    await expect(disclosure).toHaveAttribute('aria-expanded', 'true')
    await expect(error).toBeVisible()
    await expect(to).toBeVisible()
    await expect(to).toHaveValue('')
    expect(new URL(page.url()).search).toBe('')
    expect(requests).toEqual(before)
    await to.fill('2026-11-30')
    await submit.click()
    await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
    await expect(error).toHaveCount(0)
    expect(new URL(page.url()).search).toBe('?from=2026-11-01&to=2026-11-30')
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false')

    await disclosure.click()
    await to.fill('2026-10-31')
    await disclosure.click()
    await submit.click()
    await expect(disclosure).toHaveAttribute('aria-expanded', 'true')
    await expect(error).toBeVisible()
    expect(new URL(page.url()).search).toBe('?from=2026-11-01&to=2026-11-30')
    await page.getByRole('button', { name: pt ? 'Limpar filtros' : 'Clear filters' }).click()
    await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    await expect(error).toHaveCount(0)
    expect(new URL(page.url()).search).toBe('')
  })
}
