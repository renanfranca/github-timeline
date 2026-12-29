import { expect, test, type Locator, type Page } from '@playwright/test'
import { expectVisibleFilterFocus, filterControls } from './support/filter-focus'
import { fixtureData } from '../fixtures/browser-data'
import { monthRows } from './support/feed-rows'
import { languages, type SiteText } from './support/site-text'

async function chooseStar(page: Page, text: SiteText) {
  const controls = filterControls(page, text)
  const star = controls.radio('Star')
  await fixtureData(page, undefined, { '2026-12': monthRows('2026-12', 30) })
  await page.goto(text.home)
  await expect(page.locator('.event-row').nth(10)).toBeVisible()
  await controls.outer.click()
  await controls.picker.click()
  await star.check()
  await star.focus()
  return { ...controls, star, tagDeleted: controls.radio(text.tagDeleted) }
}

const placeBelowSearch = (radio: Locator) =>
  radio.evaluate((input) => {
    const row = input.closest('form')!.querySelector('.search-field')!
    const gap = input.getBoundingClientRect().top - row.getBoundingClientRect().bottom
    window.scrollBy(0, gap - 8)
  })

const isBehindSearch = (radio: Locator) =>
  radio.evaluate((input) => {
    const rect = input.getBoundingClientRect()
    const row = input
      .closest('form')!
      .querySelector('.search-field')!
      .getBoundingClientRect()
    return rect.top < row.bottom && rect.bottom > row.top
  })

async function expectVisibleChoice(radio: Locator) {
  await expect(radio).toBeChecked()
  await expectVisibleFilterFocus(radio, 'keyboard choice')
}

const topOf = async (control: Locator) => (await control.boundingBox())!.y

async function bottomOf(control: Locator) {
  const { y, height } = (await control.boundingBox())!
  return y + height
}

const scrollTo = (page: Page, top: number) =>
  page.evaluate((y) => window.scrollTo(0, y), top)

for (const text of languages) {
  test(`keyboard focus stays visible across activity groups at the scroll boundary in ${text.locale}`, async ({
    page,
  }, testInfo) => {
    const { checked, picker, star, tagDeleted } = await chooseStar(page, text)
    await placeBelowSearch(star)
    expect(await isBehindSearch(tagDeleted)).toBe(true)

    await page.keyboard.press('ArrowUp')
    await expectVisibleChoice(tagDeleted)
    await page.screenshot({ path: testInfo.outputPath('keyboard-reverse.png') })
    await page.keyboard.press('ArrowDown')
    await expectVisibleChoice(star)
    await page.screenshot({ path: testInfo.outputPath('keyboard-forward.png') })
    await expect(checked).toHaveCount(1)
    await expect(picker).toContainText('Star')
  })

  // The search row belongs to the form and leaves the viewport when scrolling the feed.
  test(`the search row leaves the screen with the form in ${text.locale}`, async ({
    page,
  }, testInfo) => {
    const { outer, picker, star, submit } = await chooseStar(page, text)

    await page.locator('.event-row').nth(10).scrollIntoViewIfNeeded()
    await expect.poll(() => bottomOf(submit)).toBeLessThanOrEqual(0)
    await expect(picker).toContainText('Star')
    await page.screenshot({ path: testInfo.outputPath('past-open-form.png') })

    await scrollTo(page, 0)
    await picker.press('Enter')
    await expect(star).toBeHidden()
    const initial = await topOf(submit)
    await scrollTo(page, 250)
    await expect.poll(() => topOf(submit)).toBeCloseTo(initial - 250, 0)
    await scrollTo(page, 0)
    await outer.click()
    await expect(picker).toBeHidden()
    await expect(outer).toHaveAttribute('aria-expanded', 'false')
    await page.screenshot({ path: testInfo.outputPath('closed-form.png') })
    await scrollTo(page, 250)
    await expect.poll(() => topOf(submit)).toBeCloseTo(initial - 250, 0)
  })
}
