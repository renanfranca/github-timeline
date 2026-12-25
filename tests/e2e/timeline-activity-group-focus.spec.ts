import { expect, test, type Locator } from '@playwright/test'
import { expectVisibleFilterFocus } from './support/filter-focus'
import { fixtureData } from '../fixtures/browser-data'
import { monthRows } from './support/feed-rows'

for (const locale of ['en', 'pt'] as const) {
  test(`keyboard focus stays visible across activity groups at the scroll boundary in ${locale}`, async ({ page }, testInfo) => {
    const pt = locale === 'pt'
    await fixtureData(page, undefined, { '2026-12': monthRows('2026-12', 30) })
    await page.goto(pt ? 'pt/' : './')
    const outer = page.getByRole('button', { name: pt ? 'Filtros' : 'Filters', exact: true })
    const picker = page.getByLabel(pt ? 'Tipo de atividade' : 'Activity type', { exact: true })
    const submit = page.getByRole('button', { name: pt ? 'Buscar' : 'Search', exact: true })
    const star = page.getByRole('radio', { name: 'Star', exact: true })
    const tagDeleted = page.getByRole('radio', { name: pt ? 'Tag excluída' : 'Tag deleted', exact: true })
    await expect(page.locator('.event-row').nth(10)).toBeVisible()
    await outer.click()
    await picker.click()
    await star.check()
    await star.focus()

    // Put the focused option just below the search row, with its predecessor behind it.
    await star.evaluate(input => {
      const row = input.closest('form')!.querySelector('.search-field')!
      window.scrollBy(0, input.getBoundingClientRect().top - row.getBoundingClientRect().bottom - 8)
    })
    const hiddenPredecessor = await tagDeleted.evaluate(input => {
      const rect = input.getBoundingClientRect()
      const row = input.closest('form')!.querySelector('.search-field')!.getBoundingClientRect()
      return rect.top < row.bottom && rect.bottom > row.top
    })
    expect(hiddenPredecessor).toBe(true)

    async function expectVisibleFocus(radio: Locator) {
      await expect(radio).toBeChecked()
      await expectVisibleFilterFocus(radio, `keyboard ${locale} ${testInfo.project.name} ${await radio.getAttribute('value')}`)
    }

    await page.keyboard.press('ArrowUp')
    await expectVisibleFocus(tagDeleted)
    await page.screenshot({ path: testInfo.outputPath('keyboard-reverse.png') })
    await page.keyboard.press('ArrowDown')
    await expectVisibleFocus(star)
    await page.screenshot({ path: testInfo.outputPath('keyboard-forward.png') })
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(1)
    await expect(picker).toContainText('Star')

    // The search row belongs to the form and leaves the viewport when scrolling the feed.
    await page.locator('.event-row').nth(10).scrollIntoViewIfNeeded()
    await expect.poll(async () => {
      const bounds = (await submit.boundingBox())!
      return bounds.y + bounds.height
    }).toBeLessThanOrEqual(0)
    await expect(picker).toContainText('Star')
    await page.screenshot({ path: testInfo.outputPath('past-open-form.png') })

    await page.evaluate(() => scrollTo(0, 0))
    await picker.press('Enter')
    await expect(star).toBeHidden()
    const initialY = (await submit.boundingBox())!.y
    await page.evaluate(() => scrollTo(0, 250))
    await expect.poll(async () => (await submit.boundingBox())!.y).toBeCloseTo(initialY - 250, 0)
    await page.evaluate(() => scrollTo(0, 0))
    await outer.click()
    await expect(picker).toBeHidden()
    await expect(outer).toHaveAttribute('aria-expanded', 'false')
    await page.screenshot({ path: testInfo.outputPath('closed-form.png') })
    await page.evaluate(() => scrollTo(0, 250))
    await expect.poll(async () => (await submit.boundingBox())!.y).toBeCloseTo(initialY - 250, 0)
  })
}
