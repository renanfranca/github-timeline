import { expect, test } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'
import { expectNoSidewaysScroll, queryOf, switchToDark } from './support/page-state'

test('direct locale routes use the native navigation and correct language', async ({
  page,
}) => {
  await page.goto('./')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(
    page.getByRole('heading', { name: 'GitHub activity timeline' }),
  ).toBeVisible()
  await page.goto('pt/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR')
  await expect(page.getByRole('heading', { name: 'Atividade no GitHub' })).toBeVisible()
  await expect(
    page.getByRole('link', { name: 'GitHub', exact: true }).first(),
  ).toHaveAttribute('href', 'https://github.com/renanfranca')
})

test('a direct filtered link shows the actual accepted PR and preserves selection across locale navigation', async ({
  page,
}) => {
  await fixtureData(page)
  await page.goto('./?month=2026-11&type=pr_merged&repo=example%2Fproject&q=seed')
  await expect(page.getByRole('link', { name: 'Seed acceptance' })).toBeVisible()
  await expect(page.getByText('09:28')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Filters', exact: true })).toContainText(
    'All merged PRs · 2026-11 · example/project',
  )
  await expect(page.getByRole('link', { name: 'Seed opening' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Português', exact: true }).click()
  await expect(page).toHaveURL(
    /\/pt\/\?month=2026-11&type=pr_merged&repo=example%2Fproject&q=seed/,
  )
  await expect(
    page.locator('.event-row').getByText('PR aceito', { exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Filtros', exact: true })).toContainText(
    'Todos os PRs mesclados · 2026-11 · example/project',
  )
  await expect(page.getByRole('link', { name: 'Seed acceptance' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('link', { name: 'Seed acceptance' })).toBeVisible()
})

test('filter changes and browser history restore the exact period and visible rows', async ({
  page,
}) => {
  await fixtureData(page)
  await page.goto('./?month=2026-11')
  await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Starred example' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await page.getByLabel('Activity type', { exact: true }).click()
  await page.getByRole('radio', { name: 'All actions', exact: true }).check()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page).toHaveURL(/type=all/)
  await expect(page.getByRole('link', { name: 'Starred example' })).toBeVisible()
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await page.getByLabel('Repository', { exact: true }).fill('does/not-exist')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(
    page.getByText('No matching activity in the published data.'),
  ).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('link', { name: 'Starred example' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Filters', exact: true })).toContainText(
    'All actions · 2026-11',
  )
  await page.goForward()
  await expect(
    page.getByText('No matching activity in the published data.'),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Filters', exact: true })).toContainText(
    'does/not-exist',
  )
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  expect(queryOf(page)).toBe('')
  await expect(page.getByRole('link', { name: 'Starred example' })).toHaveCount(0)
})

test('the default unbounded feed is shareable and the layout remains usable in both appearances', async ({
  page,
}, testInfo) => {
  await fixtureData(page)
  await page.goto('./')
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  expect(queryOf(page)).toBe('')
  await expect(page.getByLabel('Period')).toBeHidden()
  await expect(
    page.getByRole('button', { name: 'Filters', exact: true }),
  ).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByLabel('Period')).toHaveValue('all')
  await expect(page.getByLabel('Activity type', { exact: true })).toContainText(
    'My contributions',
  )
  await expect(
    page.getByRole('radio', { checked: true, includeHidden: true }),
  ).toHaveValue('')
  await expect(page.getByRole('button', { name: 'Previous' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible()
  await expectNoSidewaysScroll(page)
  await page.screenshot({
    path: testInfo.outputPath('timeline-light.png'),
    fullPage: true,
  })
  await switchToDark(page)
  await page.screenshot({
    path: testInfo.outputPath('timeline-dark.png'),
    fullPage: true,
  })
})
