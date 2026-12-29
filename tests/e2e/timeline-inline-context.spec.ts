import { expect, test, type Page } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'
import { type TimelineEvent } from '../../src/timeline/events'
import { contextLanguages } from './support/context-text'
import { row, prOpen, months, rowOf } from './support/inline-context-data'
import { details, publishContext, repositories } from './support/inline-context-texts'
import { dataRequests, scrollPosition } from './support/page-state'

const detailFiles = (requests: string[]) =>
  requests.filter((path) => path.startsWith('details/')).sort()

const detailsOf = (page: Page, subject: string, label: string) =>
  rowOf(page, subject).getByRole('button', { name: new RegExp('^' + label) })

const novemberDetails = '**/data/details/2026/2026-11.json'

const sha = 'c'.repeat(40)
const commitRow = row({
  id: 'repo:42:commit:' + sha,
  type: 'commit',
  resource: { sha },
  subject: 'Fix the cursor',
  url: 'https://github.com/example/project/commit/' + sha,
  timestamp: '2026-11-29T09:00:00Z',
  localDate: '2026-11-29',
} as Partial<TimelineEvent>)

const publishCommit = (page: Page) =>
  fixtureData(
    page,
    undefined,
    { ...months, '2026-11': [...months['2026-11'], commitRow] },
    {
      details: {
        ...details,
        '2026-11': [
          ...details['2026-11'],
          {
            id: commitRow.id,
            kind: 'commit',
            text: 'Fix the cursor',
            capturedAt: '2026-11-30T10:00:00Z',
          },
        ],
      },
      repositories,
    },
  )

for (const text of contextLanguages) {
  test(`expands details of rows in different months by keyboard without moving focus, scroll or URL in ${text.locale}`, async ({
    page,
  }) => {
    await publishContext(page)
    const requests = dataRequests(page)
    const december = detailsOf(
      page,
      'December change',
      text.details + '.*December change',
    )
    const november = detailsOf(page, 'Add timeline', text.details + '.*Add timeline')
    const region = rowOf(page, 'Add timeline').locator('.event-detail')
    await page.goto(text.home)

    await expect(november).toBeVisible()
    await expect(december).toHaveAttribute('aria-expanded', 'false')
    expect(detailFiles(requests)).toEqual([])
    const url = page.url()
    await december.focus()
    const atDecember = await scrollPosition(page)
    await page.keyboard.press('Enter')
    await expect(page.getByText('December description')).toBeVisible()
    await expect(december).toHaveAttribute('aria-expanded', 'true')
    await expect(december).toBeFocused()
    expect(await scrollPosition(page)).toBe(atDecember)
    await november.focus()
    const atNovember = await scrollPosition(page)
    await page.keyboard.press('Space')
    await expect(region.locator('strong')).toHaveText('timeline')
    await expect(november).toBeFocused()
    expect(await scrollPosition(page)).toBe(atNovember)
    expect(page.url()).toBe(url)
  })

  test(`an open detail names its kind, its date and its source in ${text.locale}`, async ({
    page,
  }) => {
    await publishContext(page)
    const row = rowOf(page, 'Add timeline')
    const region = row.locator('.event-detail')
    await page.goto(text.home)
    await detailsOf(page, 'Add timeline', text.details).click()

    await expect(region).toContainText(text.prDescription)
    await expect(region).toContainText(text.captured)
    await expect(region.getByRole('link', { name: text.viewOnGithub })).toHaveAttribute(
      'href',
      prOpen.url,
    )
    const bounds = await region.boundingBox()
    const rowBounds = await row.boundingBox()
    expect(bounds!.y).toBeGreaterThan(rowBounds!.y)
    await expect(page.locator('li.event-row .event-detail')).toHaveCount(1)
  })

  test(`closes and opens a detail again without another request in ${text.locale}`, async ({
    page,
  }) => {
    await publishContext(page)
    const requests = dataRequests(page)
    const region = rowOf(page, 'Add timeline').locator('.event-detail')
    await page.goto(text.home)
    await detailsOf(page, 'December change', text.details).press('Enter')
    await detailsOf(page, 'Add timeline', text.details).press('Enter')

    await expect(region.locator('strong')).toHaveText('timeline')
    await page.keyboard.press('Enter')
    await expect(region).toHaveCount(0)
    await expect(page.getByText('December description')).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(region).toBeVisible()
    expect(detailFiles(requests)).toEqual([
      'details/2026/2026-11.json',
      'details/2026/2026-12.json',
    ])
  })

  test(`shows a localized announced error with Retry when details fail in ${text.locale}`, async ({
    page,
  }) => {
    await publishContext(page)
    await page.route(novemberDetails, (route) => route.fulfill({ status: 503 }), {
      times: 1,
    })
    const november = rowOf(page, 'Add timeline')
    const status = november.locator('.event-detail [role="status"]')
    await page.goto(text.home)
    await detailsOf(page, 'Add timeline', text.details).click()

    await expect(status).toContainText(text.detailsFailed)
    await expect(status).toHaveAttribute('aria-live', 'polite')
    await detailsOf(page, 'December change', text.details).click()
    await expect(page.getByText('December description')).toBeVisible()
    await november.getByRole('button', { name: text.retry }).click()
    await expect(november.locator('.event-detail strong')).toHaveText('timeline')
  })

  test(`names the detail region after the row kind while its details fail in ${text.locale}`, async ({
    page,
  }) => {
    await publishCommit(page)
    await page.route(novemberDetails, (route) => route.fulfill({ status: 503 }))
    const commit = rowOf(page, 'Fix the cursor')
    await page.goto(text.home)

    await detailsOf(page, 'Fix the cursor', text.details).click()

    await expect(commit.getByRole('button', { name: text.retry })).toBeVisible()
    await expect(commit.getByRole('region', { name: text.commitMessage })).toBeVisible()
    await expect(page.getByRole('region', { name: text.prDescription })).toHaveCount(0)
  })
}
