import { expect, test } from '@playwright/test'
import { fixtureData, monthlyRequests } from '../fixtures/browser-data'
import { opening } from '../fixtures/activity'
import { acceptedPR } from './support/activity-filters'
import { queryOf, scrollToEnd } from './support/page-state'

const december = Array.from({ length: 31 }, (_, i) => acceptedPR(1001 + i, '2026-12'))
const november = Array.from({ length: 4 }, (_, i) => acceptedPR(2001 + i, '2026-11'))
const mixed = december.flatMap((row, i) => [
  row,
  opening({
    id: row.id + '-unmatched',
    type: i % 2 === 0 ? 'pr_merged' : 'pr_opened',
    timestamp: row.timestamp,
    localDate: row.localDate,
    subject: 'Unmatched ' + i,
    resource: { number: 3001 + i },
    url: 'https://github.com/example/project/pull/' + (3001 + i),
  }),
])

test('a dense accepted PR selection consumes matching rows in batches before requesting older months', async ({
  page,
}) => {
  await fixtureData(page, undefined, {
    '2026-12': mixed,
    '2026-11': november,
  })
  const requests = monthlyRequests(page)
  const links = page.locator('.event-row a')

  await page.goto('./?type=pr_accepted')
  await expect(links).toHaveCount(30)
  await expect(links).toHaveText(december.slice(0, 30).map((row) => row.subject))
  expect(requests).toEqual(['2026/2026-12.json'])
  await scrollToEnd(page)
  await expect(links).toHaveCount(35)
  await expect(page.getByText('End of available results.')).toBeVisible()
  expect(
    await links.evaluateAll((items) => items.map((item) => item.getAttribute('href'))),
  ).toEqual([...december, ...november].map((row) => row.url))
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  expect(queryOf(page)).toBe('?type=pr_accepted')
})
