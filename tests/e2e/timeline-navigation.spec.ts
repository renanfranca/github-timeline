import { test, expect } from '@playwright/test'

test('direct locale routes use the native navigation and correct language', async ({ page }) => {
  await page.goto('./')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByRole('heading', { name: 'GitHub activity timeline' })).toBeVisible()
  await page.goto('pt/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR')
  await expect(page.getByRole('heading', { name: 'Atividade no GitHub' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'GitHub', exact: true }).first()).toHaveAttribute('href', 'https://github.com/renanfranca')
})

import { fixtureData } from '../fixtures/browser-data'

test('a direct filtered link shows the actual accepted PR and preserves selection across locale navigation', async ({ page }) => {
  await fixtureData(page)
  await page.goto('./?month=2026-11&type=pr_merged&repo=example%2Fproject&q=seed')
  await expect(page.getByRole('link', { name: 'Seed acceptance' })).toBeVisible()
  await expect(page.getByText('09:28')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Seed opening' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Português', exact: true }).click()
  await expect(page).toHaveURL(/\/pt\/\?month=2026-11&type=pr_merged&repo=example%2Fproject&q=seed/)
  await expect(page.getByText('PR aceito')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Seed acceptance' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('link', { name: 'Seed acceptance' })).toBeVisible()
})

test('filter changes and browser history restore the exact period and visible rows', async ({ page }) => {
  await fixtureData(page)
  await page.goto('./?month=2026-11')
  await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Starred example' })).toHaveCount(0)
  await page.getByLabel('Activity type').selectOption('all')
  await page.getByRole('button', { name: 'Apply', exact: true }).click()
  await expect(page).toHaveURL(/type=all/)
  await expect(page.getByRole('link', { name: 'Starred example' })).toBeVisible()
  await page.getByLabel('Repository', { exact: true }).fill('does/not-exist')
  await page.getByRole('button', { name: 'Apply', exact: true }).click()
  await expect(page.getByText('No matching activity in the loaded data.')).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('link', { name: 'Starred example' })).toBeVisible()
  await page.goForward()
  await expect(page.getByText('No matching activity in the loaded data.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Starred example' })).toHaveCount(0)
})

test('the default period is shareable and the layout remains usable in both appearances', async ({ page }, testInfo) => {
  await fixtureData(page)
  await page.goto('./')
  await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
  await expect(page).toHaveURL(/month=2026-12/)
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  expect(overflow).toBe(false)
  await page.screenshot({ path: testInfo.outputPath('timeline-light.png'), fullPage: true })
  const switcher = page.getByRole('switch').filter({ visible: true })
  if (!await switcher.count()) {
    await page.getByRole('button', { name: 'mobile navigation' }).click()
  }
  await page.getByRole('switch').filter({ visible: true }).first().click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.screenshot({ path: testInfo.outputPath('timeline-dark.png'), fullPage: true })
})

test('the copy action is keyboard operable and retains the selected filters', async ({ page }) => {
  await fixtureData(page)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('./?month=2026-11&type=all&q=seed')
  await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
  await page.getByRole('button', { name: 'Copy link' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Link copied')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url())
})
