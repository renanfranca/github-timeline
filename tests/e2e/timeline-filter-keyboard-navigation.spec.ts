import { expect, test } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'
import { alignBelowSearch, expectVisibleFilterFocus, filterControls, focusGeometry } from './support/filter-focus'

for (const locale of ['en', 'pt'] as const) {
  test(`filter controls remain visible during reverse and forward keyboard navigation in ${locale}`, async ({ page }, testInfo) => {
    const pt = locale === 'pt'
    const widths = testInfo.project.name === 'desktop' ? [1280] : [390, 412]
    const { outer, clear, period, repository, picker, standard, all, submit, query, from, to } = filterControls(page, pt)
    const rows = page.locator('.event-row a')
    const summary = page.locator('#timeline-filter-summary')
    const requests: string[] = []
    await fixtureData(page)
    page.on('request', request => {
      if (request.url().includes('/data/')) requests.push(request.url())
    })

    for (const width of widths) {
      const context = `${locale} ${width}`
      await page.setViewportSize({ width, height: width === 1280 ? 720 : 839 })
      await page.goto(pt ? 'pt/' : './')
      await expect(rows).toHaveText(['December activity', 'Seed acceptance', 'Seed opening'])
      await expect(page.getByText(pt ? 'Fim dos resultados disponíveis.' : 'End of available results.')).toBeVisible()
      const before = [...requests]
      const url = page.url()
      const applied = await summary.innerText()

      await outer.focus()
      await page.keyboard.press('Enter')
      await picker.focus()
      await page.keyboard.press('Enter')
      await page.keyboard.press('Tab')
      await expect(standard).toBeFocused()
      await expect(standard).toBeChecked()
      await page.keyboard.press('ArrowDown')
      await expect(all).toBeFocused()
      await expect(all).toBeChecked()
      await page.keyboard.press('ArrowUp')
      await expect(standard).toBeChecked()
      await alignBelowSearch(standard, width !== 1280)
      const first = await expectVisibleFilterFocus(standard, `${context} radio before Shift+Tab`)
      expect(first.search.top).toBeGreaterThanOrEqual(first.headerBottom)
      expect(first.rect.top - first.search.bottom).toBeCloseTo(10, 0)
      const hiddenSummary = await focusGeometry(picker)
      console.log(`${context} summary before Shift+Tab: ${JSON.stringify(hiddenSummary)}`)
      expect(hiddenSummary.hit).toBe(false)
      expect(hiddenSummary.rect.top).toBeLessThan(hiddenSummary.search.bottom)

      await page.keyboard.press('Shift+Tab')
      await expectVisibleFilterFocus(picker, `${context} summary after Shift+Tab`)
      await page.screenshot({ path: testInfo.outputPath(`filter-summary-${width}.png`) })
      await expect(standard).toBeChecked()
      await expect(page.getByRole('radio')).toHaveCount(31)
      await expect(summary).toHaveText(applied)
      await expect(rows).toHaveText(['December activity', 'Seed acceptance', 'Seed opening'])
      expect(page.url()).toBe(url)
      expect(requests).toEqual(before)

      if (width !== 1280) {
        await alignBelowSearch(picker, true)
        const hiddenRepository = await focusGeometry(repository)
        console.log(`${context} repository before Shift+Tab: ${JSON.stringify(hiddenRepository)}`)
        expect(hiddenRepository.hit).toBe(false)
        expect(hiddenRepository.rect.top).toBeLessThan(hiddenRepository.search.bottom)
      }
      for (const [control, name] of [[repository, 'repository'], [period, 'period'], [clear, 'clear'], [outer, 'filters'], [submit, 'submit'], [query, 'query']] as const) {
        await page.keyboard.press('Shift+Tab')
        await expectVisibleFilterFocus(control, `${context} reverse ${name}`)
        if (control === repository) await page.screenshot({ path: testInfo.outputPath(`filter-repository-${width}.png`) })
      }
      for (const [control, name] of [[submit, 'submit'], [outer, 'filters'], [clear, 'clear'], [period, 'period'], [repository, 'repository'], [picker, 'summary'], [standard, 'radio']] as const) {
        const previous = await focusGeometry(control)
        await page.keyboard.press('Tab')
        const focused = await expectVisibleFilterFocus(control, `${context} forward ${name}`)
        if (previous.hit && previous.rect.top - focused.outline >= previous.topBoundary && previous.rect.bottom + focused.outline <= previous.height) {
          expect(focused.scroll).toBe(previous.scroll)
        }
      }
      await expect(standard).toBeChecked()
      await expect(page.getByRole('radio', { checked: true })).toHaveCount(1)

      await period.selectOption('interval')
      await from.fill('2026-12-20')
      await to.fill('2026-11-01')
      await picker.focus()
      await page.keyboard.press('Shift+Tab')
      await expectVisibleFilterFocus(repository, `${context} interval repository`)
      if (width !== 1280) {
        await alignBelowSearch(repository, true)
        const hiddenDate = await focusGeometry(to)
        console.log(`${context} date before Shift+Tab: ${JSON.stringify(hiddenDate)}`)
        expect(hiddenDate.hit).toBe(false)
      }
      await page.keyboard.press('Shift+Tab')
      await expectVisibleFilterFocus(to, `${context} interval to`)
      if (width !== 1280) await alignBelowSearch(to, true)
      // Chromium's native date control tabs through its individual date segments.
      for (let segment = 0; segment < 4; segment++) {
        await page.keyboard.press('Shift+Tab')
        if ((await focusGeometry(from)).focused) break
        await expectVisibleFilterFocus(to, `${context} interval to segment`)
      }
      await expectVisibleFilterFocus(from, `${context} interval from`)
      await expect(from).toHaveValue('2026-12-20')
      await expect(to).toHaveValue('2026-11-01')
      await expect(period).toHaveValue('interval')
      await expect(standard).toBeChecked()
      await expect(summary).toHaveText(applied)
      await expect(rows).toHaveText(['December activity', 'Seed acceptance', 'Seed opening'])
      expect(page.url()).toBe(url)
      expect(requests).toEqual(before)

      await picker.focus()
      await page.keyboard.press('Enter')
      await expect(standard).toBeHidden()
      const closed = await focusGeometry(repository)
      await page.keyboard.press('Shift+Tab')
      const closedRepository = await expectVisibleFilterFocus(repository, `${context} closed picker repository`)
      expect(closedRepository.scroll).toBe(closed.scroll)
      await page.keyboard.press('Tab')
      const closedSummary = await expectVisibleFilterFocus(picker, `${context} closed picker summary`)
      expect(closedSummary.scroll).toBe(closedRepository.scroll)
      await page.keyboard.press('Enter')
      await expect(standard).toBeChecked()
      await expect(from).toHaveValue('2026-12-20')
      await expect(to).toHaveValue('2026-11-01')
      await expect(summary).toHaveText(applied)
      await expect(rows).toHaveText(['December activity', 'Seed acceptance', 'Seed opening'])
      expect(page.url()).toBe(url)
      expect(requests).toEqual(before)
    }
  })
}
