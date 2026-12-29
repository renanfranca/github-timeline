import { expect, test, type Page } from '@playwright/test'
import { filterControls } from './support/filter-focus'
import { expectNoSidewaysScroll, queryOf, switchToDark } from './support/page-state'
import { desktop } from './support/screens'
import { languages, type SiteText } from './support/site-text'

async function openPublishedFeed(page: Page, text: SiteText) {
  await page.goto(text.home)
  const firstActivity = page.locator('.event-row').first()
  await expect(firstActivity).toBeVisible({ timeout: 15_000 })
  return { firstActivity, ...filterControls(page, text) }
}

for (const text of languages) {
  test(`the real projection opens compact and unfiltered in ${text.locale}`, async ({
    page,
  }, testInfo) => {
    const opened = await openPublishedFeed(page, text)
    const { firstActivity, outer, period, picker } = opened
    const dates = '.filters input[type=date], .filters input[type=month]'
    const more = page.getByRole('status').filter({ hasText: text.moreResults })

    await expect(page.locator('html')).toHaveAttribute('lang', text.lang)
    await expect(outer).toHaveAttribute('aria-expanded', 'false')
    await expect(outer).toContainText(text.entireHistory)
    await expect(outer).toContainText(text.myContributions)
    await expect(period).toBeHidden()
    await expect(picker).toBeHidden()
    await expect(period.locator('option:checked')).toHaveText(text.entireHistory)
    await expect(picker).toContainText(text.myContributions)
    await expect(
      page.getByRole('radio', { checked: true, includeHidden: true }),
    ).toHaveValue('')
    await expect(page.locator(dates)).toHaveCount(0)
    await expect(firstActivity.locator('a')).toHaveAttribute(
      'href',
      /^https:\/\/github\.com\//,
    )
    await expect(more).toBeVisible()
    expect(queryOf(page)).toBe('')
    await expectNoSidewaysScroll(page)
    await page.screenshot({ path: testInfo.outputPath('real-light.png') })
  })

  test(
    `the first real activity needs no scrolling on a desktop in ${text.locale}`,
    { tag: desktop.tag },
    async ({ page }) => {
      const { firstActivity } = await openPublishedFeed(page, text)

      const bounds = await firstActivity.boundingBox()

      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(page.viewportSize()!.height)
    },
  )

  test(`Search follows the title by keyboard in the real projection in ${text.locale}`, async ({
    page,
  }) => {
    const { query, submit } = await openPublishedFeed(page, text)

    await query.focus()
    await page.keyboard.press('Tab')

    await expect(submit).toBeFocused()
    expect(
      await submit.evaluate((button) => getComputedStyle(button).outlineStyle),
    ).not.toBe('none')
  })

  test(`the open form fits the real projection in both appearances in ${text.locale}`, async ({
    page,
  }, testInfo) => {
    const { outer, period, picker } = await openPublishedFeed(page, text)

    await outer.click()
    await expect(period).toBeVisible()
    await expect(picker).toBeVisible()
    await expectNoSidewaysScroll(page)
    await page.screenshot({ path: testInfo.outputPath('real-expanded-light.png') })
    await outer.click()
    await switchToDark(page)
    await page.screenshot({
      path: testInfo.outputPath('real-dark.png'),
      animations: 'disabled',
    })
    await outer.click()
    await expect(period).toBeVisible()
    await page.screenshot({
      path: testInfo.outputPath('real-expanded-dark.png'),
      animations: 'disabled',
    })
    await expectNoSidewaysScroll(page)
  })
}
