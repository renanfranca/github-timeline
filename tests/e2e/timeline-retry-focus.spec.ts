import { expect, test, type Page } from '@playwright/test'
import { fixtureData, monthlyRequests } from '../fixtures/browser-data'
import { opening } from '../fixtures/activity'
import {
  failMonth,
  holdMonth,
  recoverMonth,
  scrollPosition,
  scrollToEnd,
} from './support/page-state'
import { languages, type SiteText } from './support/site-text'

const december = Array.from({ length: 30 }, (_, index) =>
  opening({
    id: 'december-' + String(index).padStart(2, '0'),
    subject: 'December contribution ' + index,
    localDate: '2026-12-15',
    timestamp: '2026-12-15T12:00:00Z',
  }),
)
const november = opening({ id: 'november', subject: 'Older contribution' })
const subjects = december.map((row) => row.subject)

// The older month failed, and the focus is on the button that asks for it again.
async function focusRetry(page: Page, text: SiteText) {
  await fixtureData(page, undefined, { '2026-12': december, '2026-11': [november] })
  await failMonth(page, '2026-11')
  const months = monthlyRequests(page)
  const rows = page.locator('.event-row a')
  const retry = page.getByRole('button', { name: text.retry })
  await page.goto(text.home)
  await expect(rows).toHaveCount(30)
  await scrollToEnd(page)
  await expect(retry).toBeVisible()
  await retry.focus()
  const attempts = () => months.filter((month) => month === '2026/2026-11.json').length
  return { attempts, retry, rows, position: await scrollPosition(page) }
}

// The second attempt fails too, and the third one is on its way.
async function retryTwice(page: Page, text: SiteText) {
  const feed = await focusRetry(page, text)
  await page.keyboard.press('Enter')
  await expect.poll(feed.attempts).toBe(2)
  await expect(feed.retry).toBeEnabled()
  await recoverMonth(page, '2026-11')
  const third = await holdMonth(page, '2026-11')
  await page.keyboard.press('Enter')
  await third.requested
  return { ...feed, third }
}

for (const text of languages) {
  test(`a failed keyboard retry keeps the focus and the position in ${text.locale}`, async ({
    page,
  }) => {
    const { attempts, position, retry, rows } = await focusRetry(page, text)
    const second = await holdMonth(page, '2026-11', (route) =>
      route.fulfill({ status: 404 }),
    )
    const loading = page.getByRole('status').filter({ hasText: text.loading })

    await page.keyboard.press('Enter')
    await second.requested
    await expect(retry).toBeFocused()
    await expect(retry).toBeDisabled()
    await expect(loading).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(rows).toHaveText(subjects)
    expect(attempts()).toBe(2)
    expect(await scrollPosition(page)).toBe(position)
    second.release()
    await expect(retry).toBeEnabled()
    await expect(retry).toBeFocused()
    await expect(rows).toHaveText(subjects)
    expect(await scrollPosition(page)).toBe(position)
    await expect(page.getByText(text.endOfResults)).toHaveCount(0)
  })

  test(`a successful retry moves the focus to the first new row in ${text.locale}`, async ({
    page,
  }) => {
    const { attempts, position, retry, rows, third } = await retryTwice(page, text)

    third.release()

    await expect(rows).toHaveText([...subjects, november.subject])
    await expect(retry).toHaveCount(0)
    await expect(page.getByRole('link', { name: november.subject })).toBeFocused()
    expect(attempts()).toBe(3)
    expect(await scrollPosition(page)).toBe(position)
  })

  test(`a successful retry does not scroll to a new row out of sight in ${text.locale}`, async ({
    page,
  }) => {
    const { rows, third } = await retryTwice(page, text)
    const added = page.getByRole('link', { name: november.subject })

    await page.evaluate(() => window.scrollTo(0, 0))
    third.release()

    await expect(rows).toHaveText([...subjects, november.subject])
    await expect(added).toBeFocused()
    await expect(added).not.toBeInViewport()
    expect(await scrollPosition(page)).toBe(0)
  })

  test(`a successful retry leaves a focus that moved away in ${text.locale}`, async ({
    page,
  }) => {
    const { attempts, position, retry, rows, third } = await retryTwice(page, text)
    const search = page.getByLabel(text.searchTitles)

    await search.evaluate((input) =>
      (input as HTMLElement).focus({ preventScroll: true }),
    )
    third.release()

    await expect(rows).toHaveText([...subjects, november.subject])
    await expect(retry).toHaveCount(0)
    await expect(search).toBeFocused()
    expect(attempts()).toBe(3)
    expect(await scrollPosition(page)).toBe(position)
  })
}
