import { expect, test } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'
import { opening } from '../fixtures/activity'

for (const locale of ['en', 'pt'] as const) {
  test(`Search remains reachable after scrolling to the final activity in ${locale}`, async ({ page }, testInfo) => {
    const pt = locale === 'pt'
    const route = pt ? 'pt/' : './'
    const widths = testInfo.project.name === 'desktop' ? [1280] : [390, 412]
    const outer = page.getByRole('button', { name: pt ? 'Filtros' : 'Filters', exact: true })
    const picker = page.getByLabel(pt ? 'Tipo de atividade' : 'Activity type', { exact: true })
    const submit = page.getByRole('button', { name: pt ? 'Buscar' : 'Search', exact: true })
    const fork = page.getByRole('radio', { name: 'Fork', exact: true })
    const rows = page.locator('.event-row a')
    const requests: string[] = []
    await fixtureData(page, undefined, {
      '2026-12': [opening({ id: 'december', timestamp: '2026-12-01T10:00:00Z', localDate: '2026-12-01', resource: { number: 8 }, subject: 'December activity' })],
      '2026-11': [
        opening({ subject: 'Seed opening' }),
        opening({ id: 'fork', type: 'fork', timestamp: '2026-11-29T12:00:00Z', localDate: '2026-11-29', resource: { fork: { name: 'renanfranca/project' } }, url: 'https://github.com/renanfranca/project', subject: 'Seed fork' }),
      ],
    })
    page.on('request', request => {
      if (request.url().includes('/data/')) requests.push(new URL(request.url()).pathname)
    })

    for (const width of widths) {
      await page.setViewportSize({ width, height: width === 1280 ? 720 : 839 })
      await page.goto(route)
      await expect(rows).toHaveText(['December activity', 'Seed opening'])
      await expect(page.getByText(pt ? 'Fim dos resultados disponíveis.' : 'End of available results.')).toBeVisible()
      const before = [...requests]
      const url = page.url()
      const summary = page.locator('#timeline-filter-summary')
      const applied = await summary.innerText()
      await expect(page.locator('.filters button[type=submit]')).toHaveCount(1)
      await outer.click()
      await picker.click()
      const start = await page.evaluate(() => scrollY)
      await fork.scrollIntoViewIfNeeded()
      await fork.check()
      await expect(fork).toBeChecked()
      await expect(page.getByRole('radio', { checked: true })).toHaveCount(1)
      await expect(picker).toContainText('Fork')
      await expect(outer).toHaveAttribute('aria-expanded', 'true')
      await expect(summary).toHaveText(applied)
      await expect(rows).toHaveText(['December activity', 'Seed opening'])
      expect(page.url()).toBe(url)
      expect(requests).toEqual(before)
      await expect(page.locator('.filters button[type=submit]')).toHaveCount(1)

      const geometry = await submit.evaluate(button => {
        const rect = button.getBoundingClientRect()
        const headers = Array.from(document.querySelectorAll('.VPNav, .VPLocalNav')).map(header => ({
          position: getComputedStyle(header).position,
          rect: header.getBoundingClientRect().toJSON(),
        }))
        const headerBottom = Math.max(0, ...headers.filter(header =>
          ['fixed', 'sticky'].includes(header.position) && header.rect.width > 0).map(header => header.rect.bottom))
        const row = button.closest('.search-field')!.getBoundingClientRect()
        const x = rect.x + rect.width / 2
        const y = rect.y + rect.height / 2
        return {
          rect: rect.toJSON(), row: row.toJSON(), headers, headerBottom, x, y,
          hit: button.contains(document.elementFromPoint(x, y)),
          scroll: scrollY, width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth,
        }
      })
      console.log(`Search ${locale} ${width}, start=${start}: ${JSON.stringify(geometry)}, draft requests=${JSON.stringify(before)}`)
      expect(geometry.scroll).toBeGreaterThan(start)
      expect(geometry.row.top).toBeGreaterThanOrEqual(geometry.headerBottom)
      expect(geometry.rect.top).toBeGreaterThanOrEqual(geometry.headerBottom)
      expect(geometry.rect.bottom).toBeLessThanOrEqual(geometry.height)
      expect(geometry.rect.left).toBeGreaterThanOrEqual(0)
      expect(geometry.rect.right).toBeLessThanOrEqual(geometry.width)
      expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.width)
      expect(geometry.hit).toBe(true)
      await page.screenshot({ path: testInfo.outputPath(`last-group-light-${width}.png`) })
      await page.emulateMedia({ colorScheme: 'dark' })
      await expect(page.locator('html')).toHaveClass(/dark/)
      await page.screenshot({ path: testInfo.outputPath(`last-group-dark-${width}.png`) })
      await page.emulateMedia({ colorScheme: 'light' })
      await expect(page.locator('html')).not.toHaveClass(/dark/)

      if (testInfo.project.name === 'mobile') await page.touchscreen.tap(geometry.x, geometry.y)
      else await page.mouse.click(geometry.x, geometry.y)
      await expect(rows).toHaveText(['Seed fork'])
      await expect(rows).toHaveAttribute('href', 'https://github.com/renanfranca/project')
      await expect(page).toHaveURL(/\?type=fork$/)
      await expect(outer).toHaveAttribute('aria-expanded', 'false')
      await expect(picker).toBeHidden()
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
      await expect(page.locator('.filters button[type=submit]')).toHaveCount(1)
      await page.screenshot({ path: testInfo.outputPath(`submitted-${width}.png`) })
    }
  })
}
