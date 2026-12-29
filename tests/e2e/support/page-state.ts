import { expect, type Page, type Route } from '@playwright/test'

export function dataRequests(page: Page) {
  const requests: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.includes('/data/')) requests.push(path.split('/data/')[1])
  })
  return requests
}

export const queryOf = (page: Page) => new URL(page.url()).search

export const scrollPosition = (page: Page) => page.evaluate(() => window.scrollY)

export const scrollToEnd = (page: Page) =>
  page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))

export async function expectNoSidewaysScroll(page: Page) {
  const { content, screen } = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth,
    screen: window.innerWidth,
  }))
  expect(content).toBeLessThanOrEqual(screen)
}

export async function switchToDark(page: Page) {
  const navigation = page.getByRole('button', { name: 'mobile navigation' })
  const switcher = page.getByRole('switch').filter({ visible: true })
  const folded = (await switcher.count()) === 0
  if (folded) await navigation.click()
  await switcher.first().click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  if (!folded) return
  await navigation.click()
  await expect(switcher).toHaveCount(0)
}

const fileOf = (month: string) => `**/data/${month.slice(0, 4)}/${month}.json`

export const failMonth = (page: Page, month: string) =>
  page.route(fileOf(month), (route) => route.fulfill({ status: 404 }))

export const recoverMonth = (page: Page, month: string) => page.unroute(fileOf(month))

function signal() {
  let send!: () => void
  const sent = new Promise<void>((resolve) => {
    send = resolve
  })
  return { send, sent }
}

// Holds the answer of a month until the test releases it.
export async function holdMonth(
  page: Page,
  month: string,
  answer = (route: Route) => route.fallback(),
) {
  const request = signal()
  const release = signal()
  const answered = signal()
  await page.route(fileOf(month), async (route) => {
    request.send()
    await release.sent
    // The page may have given up on the request while it was held.
    await answer(route).catch(() => {})
    answered.send()
  })
  return { requested: request.sent, release: release.send, answered: answered.sent }
}
