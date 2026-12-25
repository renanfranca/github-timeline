import { expect, test } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'
import { groups } from './support/activity-filters'

test('the selected period label fits across responsive widths in both locales', async ({ page }, testInfo) => {
  await fixtureData(page)
  const widths = testInfo.project.name === 'desktop' ? [1280] : [320, 360, 375, 390, 400, 412, 433, 434]

  for (const pt of [false, true]) {
    await page.goto(pt ? 'pt/' : './')
    await page.getByRole('button', { name: pt ? 'Filtros' : 'Filters', exact: true }).click()
    const period = page.getByRole('combobox', { name: pt ? 'Período' : 'Period' })
    const repository = page.getByLabel(pt ? 'Repositório' : 'Repository', { exact: true })
    await expect(period).toHaveValue('all')
    await expect(period.locator('option:checked')).toHaveText(pt ? 'Todo o histórico publicado' : 'Entire published history')

    for (const width of widths) {
      await page.setViewportSize({ width, height: width === 1280 ? 720 : 839 })
      await page.evaluate(() => document.fonts.ready)
      const measurement = await period.evaluate((select: HTMLSelectElement) => {
        const style = getComputedStyle(select)
        const canvas = document.createElement('canvas').getContext('2d')!
        canvas.font = style.font
        const textWidth = canvas.measureText(select.selectedOptions[0].text).width
        const contentWidth = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        return { textWidth, contentWidth, appearance: style.appearance, documentWidth: document.documentElement.scrollWidth }
      })
      console.log(`period label ${pt ? 'pt' : 'en'} ${width}: ${JSON.stringify(measurement)}`)
      expect.soft(measurement.contentWidth + 1, `period label at ${width}px (${pt ? 'pt' : 'en'})`).toBeGreaterThanOrEqual(measurement.textWidth)
      expect.soft(measurement.documentWidth).toBeLessThanOrEqual(width)
      if (width === 1280) {
        const [periodBounds, repoBounds] = await Promise.all([period.boundingBox(), repository.boundingBox()])
        expect(repoBounds!.x).toBeGreaterThan(periodBounds!.x)
        expect(repoBounds!.y).toBe(periodBounds!.y)
      }
      if (pt && [390, 400, 412, 1280].includes(width)) {
        await page.screenshot({ path: testInfo.outputPath(`period-pt-${width}.png`) })
      }
    }
  }
})

for (const locale of ['en', 'pt'] as const) {
  test(`grouped activity drafts are keyboard operable and apply only on submission in ${locale}`, async ({ page }, testInfo) => {
    const pt = locale === 'pt'
    const route = pt ? 'pt/' : './'
    const standard = pt ? 'Minhas contribuições' : 'My contributions'
    const accepted = pt ? 'PR aceito' : 'PR accepted'
    const outer = page.getByRole('button', { name: pt ? 'Filtros' : 'Filters', exact: true })
    const picker = page.getByLabel(pt ? 'Tipo de atividade' : 'Activity type', { exact: true })
    const radios = page.getByRole('radio')
    const rows = page.locator('.event-row a')
    const requests: string[] = []
    await fixtureData(page)
    page.on('request', request => {
      if (request.url().includes('/data/')) requests.push(request.url())
    })
    await page.goto(route)
    await expect(rows).toHaveText(['December activity', 'Seed acceptance', 'Seed opening'])
    await expect(page.getByText(pt ? 'Fim dos resultados disponíveis.' : 'End of available results.')).toBeVisible()
    const before = [...requests]
    const url = page.url()

    await expect(outer).toContainText(standard)
    await outer.focus()
    await page.keyboard.press('Enter')
    await expect(picker).toContainText(standard)
    await expect(radios).toHaveCount(0)
    await picker.focus()
    await page.keyboard.press('Space')
    await expect(radios).toHaveCount(31)
    for (const group of groups) {
      const fieldset = page.getByRole('group', { name: group.names[pt ? 1 : 0], exact: true })
      await expect(fieldset).toBeVisible()
      expect(await fieldset.getByRole('radio').evaluateAll(inputs => inputs.map(input => {
        const radio = input as HTMLInputElement
        return [radio.value, radio.labels?.[0]?.textContent?.trim()]
      }))).toEqual(group.options.map(option => [option[0], option[pt ? 2 : 1]]))
    }
    expect(await radios.evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value))).toEqual(groups.flatMap(group => group.options.map(option => option[0])))
    await expect(page.getByRole('radio', { name: standard, exact: true })).toBeChecked()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth))
    const first = await page.getByRole('group', { name: groups[0].names[pt ? 1 : 0], exact: true }).boundingBox()
    const fourth = await page.getByRole('group', { name: groups[3].names[pt ? 1 : 0], exact: true }).boundingBox()
    if (testInfo.project.name === 'desktop') {
      expect(fourth!.x).toBeGreaterThan(first!.x)
      expect(fourth!.y).toBe(first!.y)
    } else {
      expect(fourth!.x).toBe(first!.x)
      expect(fourth!.y).toBeGreaterThan(first!.y)
    }

    const mergedByMe = page.getByRole('radio', { name: pt ? 'PR mesclado por mim' : 'PR merged by me', exact: true })
    await mergedByMe.check()
    await mergedByMe.focus()
    await page.keyboard.press('ArrowRight')
    const selected = page.getByRole('radio', { name: accepted, exact: true })
    await expect(selected).toBeFocused()
    await expect(selected).toBeChecked()
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(1)
    await expect(picker).toContainText(accepted)
    expect(await selected.evaluate(input => getComputedStyle(input).outlineStyle)).not.toBe('none')
    await expect(outer).toContainText(standard)
    await picker.focus()
    await page.keyboard.press('Enter')
    await expect(radios).toHaveCount(0)
    await expect(picker).toContainText(accepted)
    await picker.press('Enter')
    await expect(selected).toBeChecked()
    await outer.press('Space')
    await expect(picker).toBeHidden()
    await outer.press('Enter')
    await expect(picker).toContainText(accepted)
    await expect(radios).toHaveCount(0)
    await picker.press('Enter')
    await expect(selected).toBeChecked()
    await expect(rows).toHaveText(['December activity', 'Seed acceptance', 'Seed opening'])
    expect(page.url()).toBe(url)
    expect(requests).toEqual(before)
    await page.screenshot({ path: testInfo.outputPath('grouped-light.png'), fullPage: true })

    await page.getByRole('button', { name: pt ? 'Buscar' : 'Search', exact: true }).click()
    await expect(rows).toHaveText(['Seed acceptance'])
    expect(new URL(page.url()).search).toBe('?type=pr_accepted')
    await expect(outer).toContainText(accepted)
    await expect(outer).toHaveAttribute('aria-expanded', 'false')
    await expect(picker).toBeHidden()
    await page.screenshot({ path: testInfo.outputPath('accepted-light.png'), fullPage: true })
    await outer.click()
    await expect(picker).toContainText(accepted)
    await expect(radios).toHaveCount(0)
    await picker.click()
    await expect(selected).toBeChecked()
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(1)

    await page.getByRole('button', { name: pt ? 'Limpar filtros' : 'Clear filters', exact: true }).click()
    await expect(rows).toHaveText(['December activity', 'Seed acceptance', 'Seed opening'])
    expect(new URL(page.url()).search).toBe('')
    await expect(outer).toHaveAttribute('aria-expanded', 'false')
    await expect(picker).toBeHidden()
    await outer.click()
    await expect(picker).toContainText(standard)
    await expect(radios).toHaveCount(0)
    await picker.click()
    await expect(page.getByRole('radio', { name: standard, exact: true })).toBeChecked()
  })
}
