import { expect, type Page } from '@playwright/test'
import { fixtureData, monthlyRequests } from '../../fixtures/browser-data'
import { opening } from '../../fixtures/activity'

export function monthRows(month: string, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const number = String(index + 1).padStart(3, '0')
    const resourceNumber = Number(month.slice(5)) * 1000 + index + 1
    return opening({
      id: month + '-' + number,
      subject: month + ' activity ' + number,
      timestamp: month + '-15T12:00:00Z',
      localDate: month + '-15',
      url: 'https://github.com/example/project/pull/' + resourceNumber,
      resource: { number: resourceNumber },
    })
  })
}

export async function loadTwoMonthFeed(page: Page) {
  const december = monthRows('2026-12', 65)
  const november = monthRows('2026-11', 8)
  await fixtureData(page, undefined, {
    '2026-11': november,
    '2026-12': [
      ...december,
      opening({
        id: 'star',
        type: 'star',
        resource: {},
        timestamp: '2026-12-14T12:00:00Z',
        localDate: '2026-12-14',
        subject: 'Hidden star',
      }),
    ],
  })
  const rows = page.locator('.timeline-day li')
  return {
    december,
    november,
    requests: monthlyRequests(page),
    rows,
    subjects: rows.locator('a:last-child'),
  }
}

export type TwoMonthFeed = Awaited<ReturnType<typeof loadTwoMonthFeed>>

export async function expectFirstBatch(
  page: Page,
  { december, requests, rows, subjects }: TwoMonthFeed,
) {
  await page.goto('./')
  await expect(rows).toHaveCount(30)
  expect(requests).toEqual(['2026/2026-12.json'])
  await expect(subjects).toHaveText(december.slice(0, 30).map((row) => row.subject))
}

export async function expectEveryRowLoaded(
  page: Page,
  { december, november, requests, rows, subjects }: TwoMonthFeed,
) {
  await expect(rows).toHaveCount(73)
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  await expect(subjects).toHaveText([...december, ...november].map((row) => row.subject))
  expect(
    await subjects.evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
  ).toEqual([...december, ...november].map((row) => row.url))
  await expect(page.locator('.timeline-day h2')).toHaveCount(2)
  await expect(page.getByText('End of available results.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0)
  expect(new URL(page.url()).search).toBe('')
}

export async function expectWholeFeed(
  page: Page,
  requests: string[],
  rows: { subject: string }[],
) {
  const subjects = rows.map((row) => row.subject)
  await expect(page.locator('.event-row a')).toHaveText(subjects)
  await expect(page.getByText('End of available results.')).toBeVisible()
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
}
