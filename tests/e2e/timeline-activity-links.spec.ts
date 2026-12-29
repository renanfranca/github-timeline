import { expect, test, type Page } from '@playwright/test'
import { fixtureData, monthlyRequests } from '../fixtures/browser-data'
import { opening } from '../fixtures/activity'
import { acceptedPR } from './support/activity-filters'
import { queryOf } from './support/page-state'

const accepted = acceptedPR(101, '2026-11', { subject: 'Seed change' })
const opened = opening({
  id: 'opened-101',
  resource: { number: 101 },
  url: accepted.url,
  subject: accepted.subject,
  timestamp: '2026-11-14T12:00:00Z',
  localDate: '2026-11-14',
})
const merged = opening({
  id: 'own-merge',
  type: 'pr_merged',
  resource: { number: 102 },
  url: 'https://github.com/example/project/pull/102',
  subject: 'Other merge',
  timestamp: '2026-12-15T12:00:00Z',
  localDate: '2026-12-15',
})

async function publishMerges(page: Page) {
  await fixtureData(page, undefined, {
    '2026-12': [merged],
    '2026-11': [accepted, opened],
  })
  const rows = page.locator('.event-row')
  return {
    rows,
    links: rows.locator('a'),
    labels: rows.locator('strong'),
    filters: page.getByRole('button', { name: 'Filters', exact: true }),
    picker: page.getByLabel('Activity type', { exact: true }),
  }
}

test('an aggregate merge link shows own and accepted merges', async ({ page }) => {
  const { filters, labels, links } = await publishMerges(page)

  await page.goto('./?type=pr_merged')

  await expect(links).toHaveText(['Other merge', 'Seed change'])
  await expect(labels).toHaveText(['PR merged', 'PR accepted'])
  await expect(filters).toContainText('All merged PRs')
  expect(
    await links.evaluateAll((items) => items.map((item) => item.getAttribute('href'))),
  ).toEqual([merged.url, accepted.url])
})

test('a specific merge link restores its row, label and selection after a reload', async ({
  page,
}) => {
  const { filters, labels, links, picker, rows } = await publishMerges(page)
  const requests = monthlyRequests(page)

  await page.goto('./?type=pr_accepted')

  await expect(links).toHaveText(['Seed change'])
  await expect(labels).toHaveText(['PR accepted'])
  await expect(rows).toContainText('@maintainer')
  await expect(links).toHaveAttribute('href', accepted.url)
  await expect(filters).toContainText('PR accepted')
  expect(queryOf(page)).toBe('?type=pr_accepted')
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  await page.reload()
  await expect(links).toHaveText(['Seed change'])
  await expect(filters).toHaveAttribute('aria-expanded', 'false')
  await filters.click()
  await expect(picker).toContainText('PR accepted')
  await picker.click()
  await expect(
    page.getByRole('radio', { name: 'PR accepted', exact: true }),
  ).toBeChecked()
})

test('changing the specific merge survives a reload and browser history', async ({
  page,
}) => {
  const { filters, labels, links, picker } = await publishMerges(page)
  await page.goto('./?type=pr_accepted')
  await filters.click()
  await picker.click()
  await page.getByRole('radio', { name: 'PR merged by me', exact: true }).check()
  await page.getByRole('button', { name: 'Search', exact: true }).click()

  await expect(links).toHaveText(['Other merge'])
  await expect(labels).toHaveText(['PR merged'])
  await expect(filters).toContainText('PR merged by me')
  expect(queryOf(page)).toBe('?type=pr_merged_by_me')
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
})

test('a specific merge keeps its selection in Portuguese and in the copied link', async ({
  page,
}) => {
  const { labels, links, rows } = await publishMerges(page)
  const filters = page.getByRole('button', { name: 'Filtros', exact: true })
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('./?type=pr_accepted')
  await expect(links).toHaveText(['Seed change'])

  await page.getByRole('link', { name: 'Português', exact: true }).click()

  await expect(page).toHaveURL(/\/pt\/\?type=pr_accepted$/)
  await expect(links).toHaveText(['Seed change'])
  await expect(labels).toHaveText(['PR aceito'])
  await expect(rows).toContainText('@maintainer')
  await expect(links).toHaveAttribute('href', accepted.url)
  await expect(filters).toContainText('PR aceito')
  await expect(filters).toHaveAttribute('aria-expanded', 'false')
  await page.getByRole('button', { name: 'Copiar link' }).click()
  await expect(page.getByText('Link copiado')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url())
  await filters.click()
  await page.getByLabel('Tipo de atividade', { exact: true }).click()
  await expect(page.getByRole('radio', { name: 'PR aceito', exact: true })).toBeChecked()
})
