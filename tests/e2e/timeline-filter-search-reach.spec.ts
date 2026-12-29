import { expect, test, type Locator, type Page } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'
import { opening } from '../fixtures/activity'
import { filterControls } from './support/filter-focus'
import { scrollPosition } from './support/page-state'
import { screens, type Screen } from './support/screens'
import { expectUntouchedFeed, openFeed } from './support/seed-feed'
import { languages, type SiteText } from './support/site-text'

const december = opening({
  id: 'december',
  timestamp: '2026-12-01T10:00:00Z',
  localDate: '2026-12-01',
  resource: { number: 8 },
  subject: 'December activity',
})
const seedFork = opening({
  id: 'fork',
  type: 'fork',
  timestamp: '2026-11-29T12:00:00Z',
  localDate: '2026-11-29',
  resource: { fork: { name: 'renanfranca/project' } },
  url: 'https://github.com/renanfranca/project',
  subject: 'Seed fork',
})

async function openPicker(page: Page, text: SiteText, screen: Screen) {
  await fixtureData(page, undefined, {
    '2026-12': [december],
    '2026-11': [opening({ subject: 'Seed opening' }), seedFork],
  })
  await page.setViewportSize(screen.size)
  const feed = await openFeed(page, text, ['December activity', 'Seed opening'])
  const controls = filterControls(page, text)
  await controls.outer.click()
  await controls.picker.click()
  return { feed, controls, fork: controls.radio('Fork') }
}

async function chooseLastActivity(page: Page, text: SiteText, screen: Screen) {
  const opened = await openPicker(page, text, screen)
  await opened.fork.scrollIntoViewIfNeeded()
  await opened.fork.check()
  return opened
}

const searchGeometry = (submit: Locator) =>
  submit.evaluate((button) => {
    const rect = button.getBoundingClientRect()
    const headers = Array.from(document.querySelectorAll('.VPNav, .VPLocalNav'))
      .filter((header) => ['fixed', 'sticky'].includes(getComputedStyle(header).position))
      .map((header) => header.getBoundingClientRect())
      .filter((bounds) => bounds.width > 0)
    const x = rect.x + rect.width / 2
    const y = rect.y + rect.height / 2
    return {
      rect: rect.toJSON(),
      row: button.closest('.search-field')!.getBoundingClientRect().toJSON(),
      headerBottom: Math.max(0, ...headers.map(({ bottom }) => bottom)),
      center: { x, y },
      hit: button.contains(document.elementFromPoint(x, y)),
      scroll: scrollY,
      width: innerWidth,
      height: innerHeight,
      documentWidth: document.documentElement.scrollWidth,
    }
  })

for (const text of languages) {
  for (const screen of screens) {
    const { tag } = screen
    const where = `at ${screen.size.width}px in ${text.locale}`
    const submits = '.filters button[type=submit]'

    test(
      `choosing the final activity is only a draft ${where}`,
      { tag },
      async ({ page }) => {
        const { controls, feed, fork } = await chooseLastActivity(page, text, screen)

        await expect(fork).toBeChecked()
        await expect(controls.checked).toHaveCount(1)
        await expect(controls.picker).toContainText('Fork')
        await expect(controls.outer).toHaveAttribute('aria-expanded', 'true')
        await expectUntouchedFeed(feed)
        await expect(page.locator(submits)).toHaveCount(1)
      },
    )

    test(
      `Search stays in view at the final activity ${where}`,
      { tag },
      async ({ page }, testInfo) => {
        const { controls, fork } = await openPicker(page, text, screen)
        const start = await scrollPosition(page)
        await fork.scrollIntoViewIfNeeded()

        const geometry = await searchGeometry(controls.submit)

        expect(geometry.scroll).toBeGreaterThan(start)
        expect(geometry.row.top).toBeGreaterThanOrEqual(geometry.headerBottom)
        expect(geometry.rect.top).toBeGreaterThanOrEqual(geometry.headerBottom)
        expect(geometry.rect.bottom).toBeLessThanOrEqual(geometry.height)
        expect(geometry.rect.left).toBeGreaterThanOrEqual(0)
        expect(geometry.rect.right).toBeLessThanOrEqual(geometry.width)
        expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.width)
        expect(geometry.hit).toBe(true)
        await page.screenshot({ path: testInfo.outputPath('last-group-light.png') })
        await page.emulateMedia({ colorScheme: 'dark' })
        await expect(page.locator('html')).toHaveClass(/dark/)
        await page.screenshot({ path: testInfo.outputPath('last-group-dark.png') })
        await page.emulateMedia({ colorScheme: 'light' })
        await expect(page.locator('html')).not.toHaveClass(/dark/)
      },
    )

    test(
      `Search applies the final activity from there ${where}`,
      { tag },
      async ({ page }, testInfo) => {
        const { controls, feed } = await chooseLastActivity(page, text, screen)
        const { center } = await searchGeometry(controls.submit)

        await screen.press(page, center)

        await expect(feed.rows).toHaveText(['Seed fork'])
        await expect(feed.rows).toHaveAttribute(
          'href',
          'https://github.com/renanfranca/project',
        )
        await expect(page).toHaveURL(/\?type=fork$/)
        await expect(controls.outer).toHaveAttribute('aria-expanded', 'false')
        await expect(controls.picker).toBeHidden()
        await expect.poll(() => scrollPosition(page)).toBe(0)
        await expect(page.locator(submits)).toHaveCount(1)
        await page.screenshot({ path: testInfo.outputPath('submitted.png') })
      },
    )
  }
}
