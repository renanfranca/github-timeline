import { expect, test } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'
import { filterControls } from './support/filter-focus'
import { expectNoSidewaysScroll, queryOf } from './support/page-state'
import { expectUntouchedFeed, openSeedFeed } from './support/seed-feed'
import { languages } from './support/site-text'

for (const text of languages) {
  test(`optional filters stay closed until they are asked for in ${text.locale}`, async ({
    page,
  }) => {
    await openSeedFeed(page, text)
    const { outer, period, picker, repository, submit } = filterControls(page, text)

    await expect(outer).toHaveAttribute('aria-expanded', 'false')
    await expect(period).toBeHidden()
    await expect(picker).toBeHidden()
    await expect(repository).toBeHidden()
    await expect(page.locator('.filters button[type=submit]')).toHaveCount(1)
    await expect(submit).toBeVisible()
  })

  test(`optional filters preserve drafts and submit together in ${text.locale}`, async ({
    page,
  }) => {
    const feed = await openSeedFeed(page, text)
    const controls = filterControls(page, text)
    const { outer, period, picker, query, repository } = controls

    await outer.focus()
    await page.keyboard.press('Enter')
    await expect(period).toBeVisible()
    await period.selectOption('month')
    await controls.month.fill('2026-11')
    await picker.click()
    await controls.radio(text.allMergedPrs).check()
    await repository.fill('example/project')
    await query.fill('seed')
    await outer.focus()
    await page.keyboard.press('Space')
    await expect(period).toBeHidden()
    await expectUntouchedFeed(feed)
    await page.keyboard.press('Enter')
    await expect(period).toHaveValue('month')
    await expect(picker).toContainText(text.allMergedPrs)
    await expect(
      page.getByRole('radio', { checked: true, includeHidden: true }),
    ).toHaveValue('pr_merged')
    await expect(repository).toHaveValue('example/project')
    await expect(query).toHaveValue('seed')
    await query.press('Enter')

    await expect(feed.rows).toHaveText(['Seed acceptance'])
    expect(queryOf(page)).toBe(
      '?month=2026-11&type=pr_merged&repo=example%2Fproject&q=seed',
    )
    expect(feed.requests.slice(feed.opened.requests.length)).toEqual([
      'manifest.json',
      '2026/2026-11.json',
    ])
    await expect(outer).toHaveAttribute('aria-expanded', 'false')
    await expect(outer).toContainText('2026-11')
    await expect(outer).toContainText(text.allMergedPrs)
    await expect(outer).toContainText('example/project')
  })

  test(`a long repository name fits the summary and the form in ${text.locale}`, async ({
    page,
  }) => {
    const longRepository = 'example/' + 'a'.repeat(242)
    const { outer, repository } = filterControls(page, text)
    await fixtureData(page)

    await page.goto(text.home + '?repo=' + encodeURIComponent(longRepository))

    await expect(outer).toContainText(longRepository)
    await expect(outer).toHaveAttribute('aria-expanded', 'false')
    await expectNoSidewaysScroll(page)
    await outer.click()
    await expect(repository).toHaveValue(longRepository)
    await expectNoSidewaysScroll(page)
  })

  test(`submitting a collapsed invalid interval reveals the controls in ${text.locale}`, async ({
    page,
  }) => {
    const feed = await openSeedFeed(page, text)
    const { clear, from, outer, period, query, submit, to } = filterControls(page, text)
    const error = page.getByText(text.invalidSelection)

    await outer.click()
    await period.selectOption('interval')
    await from.fill('2026-11-01')
    await outer.click()
    await expect(to).toBeHidden()
    await query.press('Enter')

    await expect(outer).toHaveAttribute('aria-expanded', 'true')
    await expect(error).toBeVisible()
    await expect(to).toBeVisible()
    await expect(to).toHaveValue('')
    expect(queryOf(page)).toBe('')
    expect(feed.requests).toEqual(feed.opened.requests)
    await to.fill('2026-11-30')
    await submit.click()
    await expect(page.getByRole('link', { name: 'Seed opening' })).toBeVisible()
    await expect(error).toHaveCount(0)
    expect(queryOf(page)).toBe('?from=2026-11-01&to=2026-11-30')
    await expect(outer).toHaveAttribute('aria-expanded', 'false')

    await outer.click()
    await to.fill('2026-10-31')
    await outer.click()
    await submit.click()
    await expect(outer).toHaveAttribute('aria-expanded', 'true')
    await expect(error).toBeVisible()
    expect(queryOf(page)).toBe('?from=2026-11-01&to=2026-11-30')
    await clear.click()
    await expect(page.getByRole('link', { name: 'December activity' })).toBeVisible()
    await expect(outer).toHaveAttribute('aria-expanded', 'false')
    await expect(error).toHaveCount(0)
    expect(queryOf(page)).toBe('')
  })
}
