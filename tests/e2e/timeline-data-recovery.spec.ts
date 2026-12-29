import { expect, test } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'
import { holdMonth, recoverMonth } from './support/page-state'

test('a delayed older response cannot replace a new selection and invalid periods are actionable', async ({
  page,
}) => {
  await fixtureData(page)
  await page.goto('./?month=2026-12')
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  const older = await holdMonth(page, '2026-11')
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await page.getByLabel('Month', { exact: true }).fill('2026-11')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await older.requested
  await expect(page).toHaveURL(/month=2026-11/)
  await page.goBack()
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  older.release()
  await older.answered
  await expect(page.getByRole('link', { name: 'Seed opening' })).toHaveCount(0)
  await page.goto('./?date=2026-02-30')
  await expect(
    page.getByText('Invalid selection. Choose a valid period and filters.'),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Reset selection' }).click()
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
})

test('a mismatched monthly response is rejected until a fresh verified copy is available', async ({
  page,
}) => {
  await fixtureData(page)
  await page.route('**/data/2026/2026-11.json', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: 2, month: '2026-11', events: [] }),
    }),
  )
  await page.goto('./?month=2026-11')
  await expect(page.getByText('Could not load all requested data.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Seed opening' })).toHaveCount(0)
  await recoverMonth(page, '2026-11')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
})

test('manifest failure is recoverable and an empty published history has usable controls', async ({
  page,
}) => {
  await fixtureData(page, undefined, {})
  await page.route('**/data/manifest.json', (route) => route.fulfill({ status: 404 }))
  await page.goto('pt/')
  await expect(
    page.getByText('Não foi possível carregar todos os dados solicitados.'),
  ).toBeVisible()
  await expect(page.getByLabel('Buscar títulos')).toBeVisible()
  await expect(page.getByText('Fim dos resultados disponíveis.')).toHaveCount(0)
  await page.unroute('**/data/manifest.json')
  await page.getByRole('button', { name: 'Tentar novamente' }).click()
  await expect(page.getByText('Nenhuma cobertura de fonte registrada.')).toBeVisible()
  await expect(page.getByText('Fim dos resultados disponíveis.')).toBeVisible()
  await page.getByLabel('Buscar títulos').fill('seed')
  await page.getByRole('button', { name: 'Buscar', exact: true }).click()
  await expect(
    page.getByText('Nenhuma atividade corresponde aos filtros nos dados publicados.'),
  ).toBeVisible()
})
