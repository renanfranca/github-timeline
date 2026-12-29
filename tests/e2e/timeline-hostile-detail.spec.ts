import { expect, test } from '@playwright/test'
import { longRow, rowOf } from './support/inline-context-data'
import { publishContext } from './support/inline-context-texts'

test('renders hostile detail text inertly within a 360 px page', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await publishContext(page)
  await page.goto('./')
  const target = rowOf(page, 'Hostile text')
  await target.getByRole('button', { name: /^Details/ }).click()
  const region = target.locator('.event-detail')
  await expect(region.locator('table')).toBeVisible()
  expect(
    await page.evaluate(() => (window as unknown as { hacked?: boolean }).hacked),
  ).toBeUndefined()
  await expect(region.locator('img, script')).toHaveCount(0)
  await expect(region.getByRole('link', { name: 'diagram' })).toHaveAttribute(
    'href',
    'https://example.com/diagram.png',
  )
  await expect(region.getByRole('link', { name: 'safe' })).toHaveAttribute(
    'rel',
    'nofollow ugc noopener noreferrer',
  )
  await expect(region.getByRole('link', { name: 'bad' })).toHaveCount(0)
  await expect(region.getByRole('link', { name: 'plain' })).toHaveCount(0)
  await expect(region).toContainText('<script>window.hacked = true</script>')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
  expect(
    await region
      .locator('pre')
      .evaluate(
        (element) =>
          element.parentElement!.scrollWidth > element.parentElement!.clientWidth,
      ),
  ).toBe(true)
})

test('links truncated detail text to GitHub', async ({ page }) => {
  await publishContext(page)
  await page.goto('./')
  const long = rowOf(page, 'Long text')
  await long.getByRole('button', { name: /^Details/ }).click()
  await expect(
    long.getByRole('link', { name: 'Continue reading on GitHub' }),
  ).toHaveAttribute('href', longRow.url)
})
