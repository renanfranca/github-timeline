import { expect, test, type Page } from '@playwright/test'
import { fixtureData, monthlyRequests } from '../fixtures/browser-data'
import { opening } from '../fixtures/activity'
import {
  monthRows,
  loadTwoMonthFeed,
  expectFirstBatch,
  expectEveryRowLoaded,
} from './support/feed-rows'
import { scrollToEnd } from './support/page-state'

test('automatically appends bounded batches, consuming cached rows before older months', async ({
  page,
}) => {
  const twoMonths = await loadTwoMonthFeed(page)
  const { rows, requests } = twoMonths

  await expectFirstBatch(page, twoMonths)
  await scrollToEnd(page)
  await expect(rows).toHaveCount(60)
  expect(requests).toEqual(['2026/2026-12.json'])
  await scrollToEnd(page)
  await expectEveryRowLoaded(page, twoMonths)
})

// Scrolls to the end, and once more in the instant the second batch is rendered.
const scrollBetweenBatches = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ rows: number; moved: boolean }>((resolve) => {
        const feed = document.querySelector('.timeline')!
        const observer = new MutationObserver(() => {
          const count = feed.querySelectorAll('.timeline-day li').length
          if (count !== 60) return
          observer.disconnect()
          queueMicrotask(() =>
            queueMicrotask(() => {
              const before = window.scrollY
              window.scrollTo(0, document.body.scrollHeight)
              resolve({ rows: count, moved: window.scrollY > before })
            }),
          )
        })
        observer.observe(feed, { childList: true, subtree: true })
        window.scrollTo(0, document.body.scrollHeight)
      }),
  )

test('automatically continues after a rapid second scroll between rendered batches', async ({
  page,
}) => {
  const twoMonths = await loadTwoMonthFeed(page)

  await expectFirstBatch(page, twoMonths)
  const rapidScroll = await scrollBetweenBatches(page)
  expect(rapidScroll).toEqual({ rows: 60, moved: true })
  await expectEveryRowLoaded(page, twoMonths)
})

test('default feed finds older contributions when newest month contains only excluded actions', async ({
  page,
}) => {
  const star = opening({
    id: 'star',
    type: 'star',
    resource: {},
    localDate: '2026-12-01',
    timestamp: '2026-12-01T12:00:00Z',
    subject: 'Star only',
  })
  const november = monthRows('2026-11', 1)
  await fixtureData(page, undefined, { '2026-12': [star], '2026-11': november })
  const requests = monthlyRequests(page)
  await page.goto('./')
  await expect(page.locator('.event-row a')).toHaveText(
    november.map((row) => row.subject),
  )
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  await expect(page.getByText('End of available results.')).toBeVisible()
})

test('continues automatic loading when the next batch still fits inside a tall viewport', async ({
  page,
}) => {
  const december = monthRows('2026-12', 65)
  const november = monthRows('2026-11', 8)
  await page.setViewportSize({ width: 1280, height: 6500 })
  await fixtureData(page, undefined, { '2026-12': december, '2026-11': november })
  const requests = monthlyRequests(page)
  await page.goto('./')
  await expect(page.locator('.event-row a')).toHaveText(
    [...december, ...november].map((row) => row.subject),
  )
  await expect(page.getByText('End of available results.')).toBeVisible()
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
})
