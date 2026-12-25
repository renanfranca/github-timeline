import { expect, test } from '@playwright/test'
import { fixtureData, monthlyRequests } from '../fixtures/browser-data'
import { opening } from '../fixtures/activity'
import { acceptedPR } from './support/activity-filters'

test('aggregate and specific merge links restore exact rows, labels and selection across navigation', async ({ page }) => {
  const accepted = acceptedPR(101, '2026-11', { subject: 'Seed change' })
  const opened = opening({
    id: 'opened-101', resource: { number: 101 }, url: accepted.url, subject: accepted.subject,
    timestamp: '2026-11-14T12:00:00Z', localDate: '2026-11-14',
  })
  const merged = opening({
    id: 'own-merge', type: 'pr_merged', resource: { number: 102 }, url: 'https://github.com/example/project/pull/102',
    subject: 'Other merge', timestamp: '2026-12-15T12:00:00Z', localDate: '2026-12-15',
  })
  await fixtureData(page, undefined, { '2026-12': [merged], '2026-11': [accepted, opened] })
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const requests = monthlyRequests(page)
  const rows = page.locator('.event-row')
  const links = rows.locator('a')
  const filters = page.getByRole('button', { name: 'Filters', exact: true })
  const picker = page.getByLabel('Activity type', { exact: true })

  await page.goto('./?type=pr_merged')
  await expect(links).toHaveText(['Other merge', 'Seed change'])
  await expect(rows.locator('strong')).toHaveText(['PR merged', 'PR accepted'])
  await expect(filters).toContainText('All merged PRs')
  expect(await links.evaluateAll(items => items.map(item => item.getAttribute('href')))).toEqual([merged.url, accepted.url])

  const start = requests.length
  await page.goto('./?type=pr_accepted')
  await expect(links).toHaveText(['Seed change'])
  await expect(rows.locator('strong')).toHaveText(['PR accepted'])
  await expect(rows).toContainText('@maintainer')
  await expect(links).toHaveAttribute('href', accepted.url)
  await expect(filters).toContainText('PR accepted')
  expect(new URL(page.url()).search).toBe('?type=pr_accepted')
  expect(requests.slice(start)).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  await page.reload()
  await expect(links).toHaveText(['Seed change'])
  await expect(filters).toHaveAttribute('aria-expanded', 'false')
  await filters.click()
  await expect(picker).toContainText('PR accepted')
  await picker.click()
  await expect(page.getByRole('radio', { name: 'PR accepted', exact: true })).toBeChecked()
  await page.getByRole('radio', { name: 'PR merged by me', exact: true }).check()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(links).toHaveText(['Other merge'])
  await expect(rows.locator('strong')).toHaveText(['PR merged'])
  await expect(filters).toContainText('PR merged by me')
  expect(new URL(page.url()).search).toBe('?type=pr_merged_by_me')
  await page.reload()
  await expect(links).toHaveText(['Other merge'])
  await page.goBack()
  await expect(links).toHaveText(['Seed change'])
  await expect(filters).toContainText('PR accepted')
  await page.goForward()
  await expect(links).toHaveText(['Other merge'])
  await expect(filters).toContainText('PR merged by me')
  await page.goBack()
  await expect(links).toHaveText(['Seed change'])

  await page.getByRole('link', { name: 'Português', exact: true }).click()
  await expect(page).toHaveURL(/\/pt\/\?type=pr_accepted$/)
  await expect(links).toHaveText(['Seed change'])
  await expect(rows.locator('strong')).toHaveText(['PR aceito'])
  await expect(rows).toContainText('@maintainer')
  await expect(links).toHaveAttribute('href', accepted.url)
  const ptFilters = page.getByRole('button', { name: 'Filtros', exact: true })
  await expect(ptFilters).toContainText('PR aceito')
  await expect(ptFilters).toHaveAttribute('aria-expanded', 'false')
  await page.getByRole('button', { name: 'Copiar link' }).click()
  await expect(page.getByText('Link copiado')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url())
  await ptFilters.click()
  await page.getByLabel('Tipo de atividade', { exact: true }).click()
  await expect(page.getByRole('radio', { name: 'PR aceito', exact: true })).toBeChecked()
})

test('a dense accepted PR selection consumes matching rows in batches before requesting older months', async ({ page }) => {
  const december = Array.from({ length: 31 }, (_, i) => acceptedPR(1001 + i, '2026-12'))
  const november = Array.from({ length: 4 }, (_, i) => acceptedPR(2001 + i, '2026-11'))
  const mixed = december.flatMap((row, i) => [
    row,
    opening({
      id: row.id + '-unmatched', type: i % 2 === 0 ? 'pr_merged' : 'pr_opened',
      timestamp: row.timestamp, localDate: row.localDate, subject: 'Unmatched ' + i,
      resource: { number: 3001 + i }, url: 'https://github.com/example/project/pull/' + (3001 + i),
    }),
  ])
  await fixtureData(page, undefined, { '2026-12': mixed, '2026-11': november })
  const requests = monthlyRequests(page)
  const links = page.locator('.event-row a')

  await page.goto('./?type=pr_accepted')
  await expect(links).toHaveCount(30)
  await expect(links).toHaveText(december.slice(0, 30).map(row => row.subject))
  expect(requests).toEqual(['2026/2026-12.json'])
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await expect(links).toHaveCount(35)
  await expect(page.getByText('End of available results.')).toBeVisible()
  expect(await links.evaluateAll(items => items.map(item => item.getAttribute('href')))).toEqual([...december, ...november].map(row => row.url))
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  expect(new URL(page.url()).search).toBe('?type=pr_accepted')
})
