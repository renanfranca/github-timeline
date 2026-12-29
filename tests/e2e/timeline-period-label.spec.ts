import { expect, test, type Locator, type Page } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'
import { filterControls } from './support/filter-focus'
import { expectNoSidewaysScroll } from './support/page-state'
import { desktop, phone, type Screen } from './support/screens'
import { languages, type SiteText } from './support/site-text'

const widths = [320, 360, 375, 390, 400, 412, 433, 434]

async function openFilters(page: Page, text: SiteText, screen: Screen) {
  await fixtureData(page)
  await page.setViewportSize(screen.size)
  await page.goto(text.home)
  const controls = filterControls(page, text)
  await controls.outer.click()
  return controls
}

async function labelWidths(period: Locator) {
  await period.page().evaluate(() => document.fonts.ready)
  return period.evaluate((select: HTMLSelectElement) => {
    const style = getComputedStyle(select)
    const canvas = document.createElement('canvas').getContext('2d')!
    canvas.font = style.font
    const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
    return {
      label: canvas.measureText(select.selectedOptions[0].text).width,
      room: select.clientWidth - padding,
    }
  })
}

for (const text of languages) {
  for (const screen of [desktop, ...widths.map(phone)]) {
    const title = `the selected period label fits at ${screen.size.width}px in ${text.locale}`

    test(title, { tag: screen.tag }, async ({ page }, testInfo) => {
      const { period } = await openFilters(page, text, screen)
      await expect(period).toHaveValue('all')
      await expect(period.locator('option:checked')).toHaveText(text.entireHistory)

      const { label, room } = await labelWidths(period)

      expect(room + 1).toBeGreaterThanOrEqual(label)
      await expectNoSidewaysScroll(page)
      await page.screenshot({ path: testInfo.outputPath('period.png') })
    })
  }

  test(
    `period and repository share a line in ${text.locale}`,
    { tag: desktop.tag },
    async ({ page }) => {
      const { period, repository } = await openFilters(page, text, desktop)

      const periodBounds = await period.boundingBox()
      const repositoryBounds = await repository.boundingBox()

      expect(repositoryBounds!.x).toBeGreaterThan(periodBounds!.x)
      expect(repositoryBounds!.y).toBe(periodBounds!.y)
    },
  )
}
