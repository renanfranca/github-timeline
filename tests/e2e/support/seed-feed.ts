import { expect, type Page } from '@playwright/test'

import { fixtureData } from '../../fixtures/browser-data'
import { dataRequests } from './page-state'
import type { SiteText } from './site-text'

export const seedSubjects = ['December activity', 'Seed acceptance', 'Seed opening']

// Opens the home page and waits until the whole feed shows the given subjects.
export async function openFeed(page: Page, text: SiteText, subjects: string[]) {
  const requests = dataRequests(page)
  const rows = page.locator('.event-row a')
  const summary = page.locator('#timeline-filter-summary')
  await page.goto(text.home)
  await expect(rows).toHaveText(subjects)
  await expect(page.getByText(text.endOfResults)).toBeVisible()
  const opened = {
    subjects,
    url: page.url(),
    requests: [...requests],
    summary: await summary.innerText(),
  }
  return { page, rows, summary, requests, opened }
}

export type Feed = Awaited<ReturnType<typeof openFeed>>

export async function openSeedFeed(page: Page, text: SiteText) {
  await fixtureData(page)
  return openFeed(page, text, seedSubjects)
}

// A draft in the form leaves the rows, the link, the summary and the requests alone.
export async function expectUntouchedFeed({
  page,
  rows,
  summary,
  requests,
  opened,
}: Feed) {
  await expect(summary).toHaveText(opened.summary)
  await expect(rows).toHaveText(opened.subjects)
  expect(page.url()).toBe(opened.url)
  expect(requests).toEqual(opened.requests)
}
