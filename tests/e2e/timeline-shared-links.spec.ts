import { expect, test } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'
import { queryOf } from './support/page-state'

test('the copy action is keyboard operable and retains the selected filters', async ({
  page,
}) => {
  await fixtureData(page)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('./?month=2026-11&type=all&q=seed')
  await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
  await page.getByRole('button', { name: 'Copy link' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Link copied')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url())
})

test('unbounded search links survive copy, locale, refresh, period removal and history', async ({
  page,
}) => {
  await fixtureData(page)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('./?q=seed')
  await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
  expect(queryOf(page)).toBe('?q=seed')
  await page.getByRole('button', { name: 'Copy link' }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url())
  await page.getByRole('link', { name: 'Português', exact: true }).click()
  await expect(page).toHaveURL(/\/pt\/\?q=seed$/)
  await page.reload()
  await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
  await page.getByRole('button', { name: 'Filtros', exact: true }).click()
  await page.getByLabel('Período').selectOption('month')
  await page.getByLabel('Mês', { exact: true }).fill('2026-12')
  await page.getByRole('button', { name: 'Buscar', exact: true }).click()
  await expect(page).toHaveURL(/month=2026-12&q=seed$/)
  await expect(
    page.getByText('Nenhuma atividade corresponde aos filtros nos dados publicados.'),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Filtros', exact: true }).click()
  await page.getByLabel('Período').selectOption('all')
  await page.getByRole('button', { name: 'Buscar', exact: true }).click()
  await expect(page).toHaveURL(/\?q=seed$/)
  await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
  await page.goBack()
  await expect(
    page.getByText('Nenhuma atividade corresponde aos filtros nos dados publicados.'),
  ).toBeVisible()
  await page.goForward()
  await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
  await page.getByRole('button', { name: 'Limpar filtros' }).click()
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  expect(queryOf(page)).toBe('')
})
