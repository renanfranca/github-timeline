import { expect, test, type Page } from '@playwright/test'
import { fixtureData, monthlyRequests } from '../fixtures/browser-data'
import { opening } from '../fixtures/activity'
import { monthRows } from './support/feed-rows'
import { filterControls } from './support/filter-focus'
import { holdMonth, queryOf, scrollPosition, scrollToEnd } from './support/page-state'
import { languages } from './support/site-text'

const older = opening({
  id: 'older',
  localDate: '2026-09-15',
  timestamp: '2026-09-15T12:00:00Z',
  subject: 'Needle contribution',
})
const star = opening({ id: 'star', type: 'star', resource: {}, subject: 'Needle star' })
const fork = opening({
  id: 'fork',
  type: 'fork',
  resource: { fork: { name: 'renanfranca/project' } },
  url: 'https://github.com/renanfranca/project',
  subject: 'Needle fork',
})

async function publishNeedles(page: Page) {
  await fixtureData(page, undefined, {
    '2026-09': [older],
    '2026-12': monthRows('2026-12', 1),
    '2026-11': [fork, star],
  })
  return {
    requests: monthlyRequests(page),
    olderLink: page.getByRole('link', { name: older.subject }),
    starLink: page.getByRole('link', { name: star.subject }),
  }
}

for (const text of languages) {
  test(`historical search skips nonmatching and unavailable months in ${text.locale}`, async ({
    page,
  }) => {
    const { olderLink, requests, starLink } = await publishNeedles(page)
    const september = await holdMonth(page, '2026-09')

    await page.goto(text.home + '?q=needle')
    await september.requested
    await expect(page.getByText(text.loading)).toBeVisible()
    await expect(page.getByText(text.noMatch)).toHaveCount(0)
    expect(requests).toEqual([
      '2026/2026-12.json',
      '2026/2026-11.json',
      '2026/2026-09.json',
    ])
    september.release()
    await expect(olderLink).toBeVisible()
    await expect(page.getByText(text.endOfResults)).toBeVisible()
    await expect(starLink).toHaveCount(0)
  })

  test(`a new historical search waits for Enter and reports no match in ${text.locale}`, async ({
    page,
  }) => {
    const { olderLink, requests } = await publishNeedles(page)
    const { query } = filterControls(page, text)
    await page.goto(text.home + '?q=needle')
    await expect(page.getByText(text.endOfResults)).toBeVisible()

    await query.fill('nonexistent')
    expect(queryOf(page)).toBe('?q=needle')
    expect(requests).toHaveLength(3)
    await expect(olderLink).toBeVisible()
    await query.press('Enter')
    await expect(page.getByText(text.noMatch)).toBeVisible()
    await expect(page.getByText(text.endOfResults)).toBeVisible()
    expect(requests).toHaveLength(6)
    await expect(page.getByText(text.incomplete)).toBeVisible()
  })

  test(`a search with an activity type finds excluded actions in ${text.locale}`, async ({
    page,
  }) => {
    const { olderLink, starLink } = await publishNeedles(page)
    const { outer, picker, query, radio, submit } = filterControls(page, text)
    await page.goto(text.home + '?q=nonexistent')
    await expect(page.getByText(text.noMatch)).toBeVisible()

    await query.fill('needle')
    await outer.click()
    await picker.click()
    await radio('Star').check()
    await submit.click()

    await expect(starLink).toBeVisible()
    await expect(olderLink).toHaveCount(0)
    expect(queryOf(page)).toBe('?type=star&q=needle')
  })

  test(`a search made further down returns to the top of the results in ${text.locale}`, async ({
    page,
  }) => {
    // On a low screen even the empty page scrolls, so only the site can return to the top.
    await page.setViewportSize({ width: 800, height: 300 })
    await fixtureData(page, undefined, { '2026-12': monthRows('2026-12', 30) })
    const { outer, picker, query, radio, submit } = filterControls(page, text)
    await page.goto(text.home)
    await query.fill('activity')
    await outer.click()
    await picker.click()
    await radio('Fork').scrollIntoViewIfNeeded()
    expect(await scrollPosition(page)).toBeGreaterThan(300)

    await submit.click()

    await expect(page.locator('.event-row a')).toHaveCount(30)
    expect(queryOf(page)).toBe('?q=activity')
    expect(await scrollPosition(page)).toBe(0)
  })

  test(`keyboard loading and automatic demand share the displayed prefix in ${text.locale}`, async ({
    page,
  }) => {
    const december = monthRows('2026-12', 32)
    const november = monthRows('2026-11', 32)
    await fixtureData(page, undefined, { '2026-12': december, '2026-11': november })
    const requests = monthlyRequests(page)
    const more = page.getByRole('button', { name: text.loadMore, exact: true })
    const rows = page.locator('.event-row a')

    await page.goto(text.home)
    await expect(rows).toHaveCount(30)
    await more.evaluate((button) =>
      (button as HTMLElement).focus({ preventScroll: true }),
    )
    const before = await scrollPosition(page)
    await page.keyboard.press('Enter')
    await expect(rows).toHaveCount(60)
    await expect(more).toBeFocused()
    expect(await scrollPosition(page)).toBe(before)
    expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
    await scrollToEnd(page)
    await page.keyboard.press('Enter')
    await expect(rows).toHaveCount(64)
    await expect(rows).toHaveText([...december, ...november].map((row) => row.subject))
    await expect(more).toBeFocused()
    await expect(more).toHaveAttribute('aria-disabled', 'true')
    await expect(page.getByText(text.endOfResults)).toBeVisible()
    expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  })
}
