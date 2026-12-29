import { expect, test, type Page } from '@playwright/test'
import { expectActivityGroups, groupsIn } from './support/activity-filters'
import { filterControls } from './support/filter-focus'
import { expectNoSidewaysScroll, queryOf } from './support/page-state'
import { desktop, phone } from './support/screens'
import { expectUntouchedFeed, openSeedFeed, seedSubjects } from './support/seed-feed'
import { languages, type SiteText } from './support/site-text'

async function openPicker(page: Page, text: SiteText) {
  const feed = await openSeedFeed(page, text)
  const controls = filterControls(page, text)
  await controls.outer.press('Enter')
  await controls.picker.press('Space')
  return { feed, controls }
}

async function draftAcceptedPrs(page: Page, text: SiteText) {
  const opened = await openPicker(page, text)
  await opened.controls.accepted.check()
  return opened
}

async function groupBounds(page: Page, text: SiteText) {
  const [overview, , , publishing] = groupsIn(text.locale)
  const boundsOf = async ({ name }: { name: string }) =>
    (await page.getByRole('group', { name, exact: true }).boundingBox())!
  return { first: await boundsOf(overview), fourth: await boundsOf(publishing) }
}

for (const text of languages) {
  test(`the picker opens by keyboard with every activity in its group in ${text.locale}`, async ({
    page,
  }) => {
    await openSeedFeed(page, text)
    const { outer, picker, radios, standard } = filterControls(page, text)

    await expect(outer).toContainText(text.myContributions)
    await outer.focus()
    await page.keyboard.press('Enter')
    await expect(picker).toContainText(text.myContributions)
    await expect(radios).toHaveCount(0)
    await picker.focus()
    await page.keyboard.press('Space')

    await expect(radios).toHaveCount(31)
    await expectActivityGroups(page, text.locale)
    const values = groupsIn(text.locale).flatMap(({ options }) =>
      options.map(([value]) => value),
    )
    expect(
      await radios.evaluateAll((inputs) =>
        inputs.map((input) => (input as HTMLInputElement).value),
      ),
    ).toEqual(values)
    await expect(standard).toBeChecked()
    await expectNoSidewaysScroll(page)
  })

  test(
    `activity groups share a line on a desktop in ${text.locale}`,
    { tag: desktop.tag },
    async ({ page }) => {
      await openPicker(page, text)

      const { first, fourth } = await groupBounds(page, text)

      expect(fourth.x).toBeGreaterThan(first.x)
      expect(fourth.y).toBe(first.y)
    },
  )

  test(
    `activity groups stack on a phone in ${text.locale}`,
    { tag: phone(412).tag },
    async ({ page }) => {
      await openPicker(page, text)

      const { first, fourth } = await groupBounds(page, text)

      expect(fourth.x).toBe(first.x)
      expect(fourth.y).toBeGreaterThan(first.y)
    },
  )

  test(`arrow keys move the checked activity in ${text.locale}`, async ({ page }) => {
    const { controls } = await openPicker(page, text)
    const { accepted, checked, outer, picker } = controls
    const mergedByMe = controls.radio(text.mergedByMe)

    await mergedByMe.check()
    await mergedByMe.focus()
    await page.keyboard.press('ArrowRight')

    await expect(accepted).toBeFocused()
    await expect(accepted).toBeChecked()
    await expect(checked).toHaveCount(1)
    await expect(picker).toContainText(text.accepted)
    expect(
      await accepted.evaluate((input) => getComputedStyle(input).outlineStyle),
    ).not.toBe('none')
    await expect(outer).toContainText(text.myContributions)
  })

  test(`closing the form keeps the draft and the feed in ${text.locale}`, async ({
    page,
  }, testInfo) => {
    const { feed, controls } = await draftAcceptedPrs(page, text)
    const { accepted, outer, picker, radios } = controls

    await picker.focus()
    await page.keyboard.press('Enter')
    await expect(radios).toHaveCount(0)
    await expect(picker).toContainText(text.accepted)
    await picker.press('Enter')
    await expect(accepted).toBeChecked()
    await outer.press('Space')
    await expect(picker).toBeHidden()
    await outer.press('Enter')
    await expect(picker).toContainText(text.accepted)
    await expect(radios).toHaveCount(0)
    await picker.press('Enter')
    await expect(accepted).toBeChecked()
    await expectUntouchedFeed(feed)
    await page.screenshot({
      path: testInfo.outputPath('grouped-light.png'),
      fullPage: true,
    })
  })

  test(`Search applies the draft and Clear restores the feed in ${text.locale}`, async ({
    page,
  }, testInfo) => {
    const { feed, controls } = await draftAcceptedPrs(page, text)
    const { accepted, checked, outer, picker, radios, standard } = controls

    await controls.submit.click()
    await expect(feed.rows).toHaveText(['Seed acceptance'])
    expect(queryOf(page)).toBe('?type=pr_accepted')
    await expect(outer).toContainText(text.accepted)
    await expect(outer).toHaveAttribute('aria-expanded', 'false')
    await expect(picker).toBeHidden()
    await page.screenshot({
      path: testInfo.outputPath('accepted-light.png'),
      fullPage: true,
    })
    await outer.click()
    await expect(picker).toContainText(text.accepted)
    await expect(radios).toHaveCount(0)
    await picker.click()
    await expect(accepted).toBeChecked()
    await expect(checked).toHaveCount(1)

    await controls.clear.click()
    await expect(feed.rows).toHaveText(seedSubjects)
    expect(queryOf(page)).toBe('')
    await expect(outer).toHaveAttribute('aria-expanded', 'false')
    await expect(picker).toBeHidden()
    await outer.click()
    await expect(picker).toContainText(text.myContributions)
    await expect(radios).toHaveCount(0)
    await picker.click()
    await expect(standard).toBeChecked()
  })
}
