import { expect, test, type Page } from '@playwright/test'
import {
  alignBelowSearch,
  coverNextStop,
  expectForwardStops,
  expectReverseStops,
  expectReverseThroughDates,
  expectVisibleFilterFocus,
  filterControls,
  focusGeometry,
} from './support/filter-focus'
import { screens, type Screen } from './support/screens'
import { expectUntouchedFeed, openSeedFeed } from './support/seed-feed'
import { languages, type SiteText } from './support/site-text'

async function openPicker(page: Page, text: SiteText, screen: Screen) {
  await page.setViewportSize(screen.size)
  const feed = await openSeedFeed(page, text)
  const controls = filterControls(page, text)
  await controls.outer.press('Enter')
  await controls.picker.press('Enter')
  await page.keyboard.press('Tab')
  return { feed, controls }
}

async function draftInterval(page: Page, text: SiteText, screen: Screen) {
  const opened = await openPicker(page, text, screen)
  await opened.controls.period.selectOption('interval')
  await opened.controls.from.fill('2026-12-20')
  await opened.controls.to.fill('2026-11-01')
  await opened.controls.picker.focus()
  return opened
}

for (const text of languages) {
  for (const screen of screens) {
    const { tag } = screen
    const where = `at ${screen.size.width}px in ${text.locale}`

    test(
      `arrow keys change the choice without applying it ${where}`,
      { tag },
      async ({ page }) => {
        const { feed, controls } = await openPicker(page, text, screen)
        const { all, radios, standard } = controls

        await expect(standard).toBeFocused()
        await expect(standard).toBeChecked()
        await page.keyboard.press('ArrowDown')
        await expect(all).toBeFocused()
        await expect(all).toBeChecked()
        await page.keyboard.press('ArrowUp')
        await expect(standard).toBeChecked()
        await expect(radios).toHaveCount(31)
        await expectUntouchedFeed(feed)
      },
    )

    test(
      `Shift+Tab brings the covered picker into view ${where}`,
      { tag },
      async ({ page }, testInfo) => {
        const { feed, controls } = await openPicker(page, text, screen)
        const { picker, standard } = controls
        await alignBelowSearch(standard, screen.mobile)
        const first = await expectVisibleFilterFocus(standard, 'radio before Shift+Tab')
        const covered = await focusGeometry(picker)

        expect(first.search.top).toBeGreaterThanOrEqual(first.headerBottom)
        expect(first.rect.top - first.search.bottom).toBeCloseTo(10, 0)
        expect(covered.hit).toBe(false)
        expect(covered.rect.top).toBeLessThan(covered.search.bottom)
        await page.keyboard.press('Shift+Tab')
        await expectVisibleFilterFocus(picker, 'picker after Shift+Tab')
        await page.screenshot({ path: testInfo.outputPath('filter-summary.png') })
        await expect(standard).toBeChecked()
        await expectUntouchedFeed(feed)
      },
    )

    test(
      `every control is visible in both tab directions ${where}`,
      { tag },
      async ({ page }) => {
        const { controls } = await openPicker(page, text, screen)
        const { checked, picker, repository, standard } = controls

        await page.keyboard.press('Shift+Tab')
        await coverNextStop(picker, repository, screen)
        await expectReverseStops(controls, [
          'repository',
          'period',
          'clear',
          'outer',
          'submit',
          'query',
        ])
        await expectForwardStops(controls, [
          'submit',
          'outer',
          'clear',
          'period',
          'repository',
          'picker',
          'standard',
        ])
        await expect(standard).toBeChecked()
        await expect(checked).toHaveCount(1)
      },
    )

    test(
      `the interval dates are visible in reverse order ${where}`,
      { tag },
      async ({ page }) => {
        const { feed, controls } = await draftInterval(page, text, screen)
        const { from, period, repository, standard, to } = controls

        await expectReverseStops(controls, ['repository'])
        await coverNextStop(repository, to, screen)
        await expectReverseStops(controls, ['to'])
        await coverNextStop(to, from, screen)
        await expectReverseThroughDates(controls)
        await expect(from).toHaveValue('2026-12-20')
        await expect(to).toHaveValue('2026-11-01')
        await expect(period).toHaveValue('interval')
        await expect(standard).toBeChecked()
        await expectUntouchedFeed(feed)
      },
    )

    test(
      `tabbing around a closed picker does not scroll ${where}`,
      { tag },
      async ({ page }) => {
        const { feed, controls } = await draftInterval(page, text, screen)
        const { from, picker, repository, standard, to } = controls

        await page.keyboard.press('Enter')
        await expect(standard).toBeHidden()
        const closed = await focusGeometry(repository)
        await page.keyboard.press('Shift+Tab')
        const reverse = await expectVisibleFilterFocus(
          repository,
          'closed picker repository',
        )
        expect(reverse.scroll).toBe(closed.scroll)
        await page.keyboard.press('Tab')
        const forward = await expectVisibleFilterFocus(picker, 'closed picker')
        expect(forward.scroll).toBe(reverse.scroll)
        await page.keyboard.press('Enter')
        await expect(standard).toBeChecked()
        await expect(from).toHaveValue('2026-12-20')
        await expect(to).toHaveValue('2026-11-01')
        await expectUntouchedFeed(feed)
      },
    )
  }
}
