import { expect, test } from '@playwright/test'
import { fixtureData, monthlyRequests } from '../fixtures/browser-data'
import { opening } from '../fixtures/activity'
import { acceptedPR } from './support/activity-filters'

test('a specific activity selection combines with period, repository and title when submitted with Enter', async ({ page }) => {
  const matching = acceptedPR(201, '2026-11', { subject: 'Seed change' })
  const otherTitle = acceptedPR(202, '2026-11', { subject: 'Different change' })
  const otherRepo = acceptedPR(203, '2026-11', {
    subject: 'Seed change', repository: { name: 'example/project-extra' }, url: 'https://github.com/example/project-extra/pull/203',
  })
  const otherMonth = acceptedPR(204, '2026-12', { subject: 'Seed change' })
  const otherMerge = opening({
    id: 'own-merge-205', type: 'pr_merged', resource: { number: 205 },
    url: 'https://github.com/example/project/pull/205', subject: 'Seed change',
  })
  await fixtureData(page, undefined, { '2026-12': [otherMonth], '2026-11': [otherMerge, matching, otherTitle, otherRepo] })
  await page.goto('pt/')
  const links = page.locator('.event-row a')
  await expect(links).toHaveCount(5)
  await page.getByRole('button', { name: 'Filtros', exact: true }).click()
  await page.getByRole('combobox', { name: 'Período', exact: true }).selectOption('month')
  await page.getByLabel('Mês', { exact: true }).fill('2026-11')
  await page.getByLabel('Repositório', { exact: true }).fill('EXAMPLE/PROJECT')
  await page.getByLabel('Tipo de atividade', { exact: true }).click()
  await page.getByRole('radio', { name: 'PR aceito', exact: true }).check()
  const search = page.getByLabel('Buscar títulos')
  await search.fill('SEED')
  await expect(links).toHaveCount(5)
  await search.press('Enter')

  const query = '?month=2026-11&type=pr_accepted&repo=EXAMPLE%2FPROJECT&q=SEED'
  await expect(links).toHaveCount(1)
  await expect(links).toHaveAttribute('href', matching.url)
  await expect(page.getByRole('button', { name: 'Filtros', exact: true })).toContainText('PR aceito · 2026-11 · EXAMPLE/PROJECT')
  await expect(page.getByRole('button', { name: 'Filtros', exact: true })).toHaveAttribute('aria-expanded', 'false')
  expect(new URL(page.url()).search).toBe(query)
  await page.reload()
  await expect(links).toHaveAttribute('href', matching.url)
  expect(new URL(page.url()).search).toBe(query)
})

for (const locale of ['en', 'pt'] as const) {
  test(`empty activity categories remain selectable and invalid subtype links recover in ${locale}`, async ({ page }) => {
    const pt = locale === 'pt'
    const route = pt ? 'pt/' : './'
    const requests = monthlyRequests(page)
    await fixtureData(page)
    await page.goto(route + '?type=review_approved')
    await expect(page.getByText(pt ? 'Nenhuma atividade corresponde aos filtros nos dados publicados.' : 'No matching activity in the published data.')).toBeVisible()
    await expect(page.getByText(pt ? 'Fim dos resultados disponíveis.' : 'End of available results.')).toBeVisible()
    await expect(page.locator('.event-row')).toHaveCount(0)
    expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json', '2026/2026-10.json'])
    await page.getByRole('button', { name: pt ? 'Filtros' : 'Filters', exact: true }).click()
    await page.getByLabel(pt ? 'Tipo de atividade' : 'Activity type', { exact: true }).click()
    const approved = page.getByRole('radio', { name: pt ? 'Revisão aprovada' : 'Review approved', exact: true })
    await expect(approved).toBeChecked()
    await expect(approved).toBeEnabled()

    for (const invalid of ['type=pr_approval', 'type=pr_accepted&type=pr_merged_by_me']) {
      await page.goto(route + '?' + invalid)
      await expect(page.getByText(pt ? 'Seleção inválida. Escolha um período e filtros válidos.' : 'Invalid selection. Choose a valid period and filters.')).toBeVisible()
      await page.getByRole('button', { name: pt ? 'Redefinir seleção' : 'Reset selection' }).click()
      await expect(page.locator('.event-row a')).toHaveText(['December activity', 'Seed acceptance', 'Seed opening'])
      expect(new URL(page.url()).search).toBe('')
    }
  })
}
