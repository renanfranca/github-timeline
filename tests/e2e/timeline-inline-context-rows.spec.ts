import { expect, test, type Page } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'
import { row, reviewComment, rowOf } from './support/inline-context-data'
import { publishContext, repositories } from './support/inline-context-texts'
import { dataRequests, scrollToEnd } from './support/page-state'

async function publishBatches(page: Page) {
  const many = Array.from({ length: 45 }, (_, index) =>
    row({
      id: 'repo:42:pr_opened:' + (100 + index),
      resource: { number: 100 + index },
      subject: 'Batch row ' + index,
      url: 'https://github.com/example/project/pull/' + (100 + index),
      timestamp: '2026-12-10T12:' + String(59 - index).padStart(2, '0') + ':00Z',
      localDate: '2026-12-10',
    }),
  )
  const batchDetails = {
    '2026-12': many
      .map((item) => ({
        id: item.id,
        kind: 'pr' as const,
        text: 'Text for ' + item.subject,
        capturedAt: '2026-12-10T13:00:00Z',
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  }
  await fixtureData(
    page,
    undefined,
    { '2026-12': many },
    { details: batchDetails, repositories },
  )
}

test('keeps open rows, focus and position while the next batch loads, without duplicate detail requests', async ({
  page,
}) => {
  await publishBatches(page)
  const requests = dataRequests(page)
  await page.goto('./')
  const first = rowOf(page, 'Batch row 0')
  const button = first.getByRole('button', { name: /^Details/ })
  await button.click()
  await expect(first.getByText('Text for Batch row 0')).toBeVisible()
  const top = await first.evaluate(
    (element) => element.getBoundingClientRect().top + window.scrollY,
  )
  await scrollToEnd(page)
  await expect(page.locator('.event-row')).toHaveCount(45)
  await expect(first.getByText('Text for Batch row 0')).toBeAttached()
  await expect(button).toBeFocused()
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  expect(
    await first.evaluate(
      (element) => element.getBoundingClientRect().top + window.scrollY,
    ),
  ).toBe(top)
  await rowOf(page, 'Batch row 40')
    .getByRole('button', { name: /^Details/ })
    .click()
  await expect(page.getByText('Text for Batch row 40')).toBeVisible()
  expect(requests.filter((path) => path.startsWith('details/'))).toEqual([
    'details/2026/2026-12.json',
  ])
})

for (const subject of [
  'refs/heads/main',
  'Merge of a maintainer PR',
  'No captured text',
]) {
  test(`shows no Details button for the row "${subject}"`, async ({ page }) => {
    await publishContext(page)
    const target = rowOf(page, subject)

    await page.goto('./?month=2026-11')

    await expect(target).toBeVisible()
    await expect(target.getByRole('button', { name: /^Details/ })).toHaveCount(0)
  })
}

test('a row without details still opens its repository card', async ({ page }) => {
  await publishContext(page)
  const merge = rowOf(page, 'Merge of a maintainer PR')
  await page.goto('./?month=2026-11')

  await merge.getByRole('button', { name: /^example\/project/ }).click()

  await expect(merge.locator('.repository-card')).toContainText('Timeline project')
})

test('labels a review comment with its file path and line and links to the comment anchor', async ({
  page,
}) => {
  await publishContext(page)
  await page.goto('pt/?month=2026-11')
  const target = rowOf(page, 'Review thread')
  await target.getByRole('button', { name: /^Detalhes/ }).click()
  const region = target.locator('.event-detail')
  await expect(region).toContainText('src/app.ts:12')
  await expect(region).toContainText('Capturado em 30 de nov. de 2026')
  await expect(region.getByRole('link', { name: 'Ver no GitHub' })).toHaveAttribute(
    'href',
    reviewComment.url,
  )
})

test('filters to the card repository while keeping the active type and search', async ({
  page,
}) => {
  await publishContext(page)
  await page.goto('./?type=all&q=e')
  const target = rowOf(page, 'Review thread')
  await target.getByRole('button', { name: /^example\/other/ }).click()
  await target.getByRole('link', { name: 'Show only this repository' }).click()
  await expect
    .poll(() => new URL(page.url()).searchParams.get('repo'))
    .toBe('example/other')
  const params = new URL(page.url()).searchParams
  expect([params.get('type'), params.get('q')]).toEqual(['all', 'e'])
  await expect(page.locator('.event-row .event-title a')).toHaveText(['Review thread'])
})

test('shows the unsupported version diagnostic and requests no monthly data', async ({
  page,
}) => {
  await publishContext(page, { version: 3 })
  const requests = dataRequests(page)
  await page.goto('pt/')
  await expect(
    page.getByRole('status').filter({
      hasText:
        'Esta página não suporta a versão dos dados publicados. Recarregue a página mais tarde.',
    }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Tentar novamente' })).toHaveCount(0)
  expect(requests).toEqual(['manifest.json'])
})

test('does not search detail text', async ({ page }) => {
  await publishContext(page)
  await page.goto('./?q=December%20description')
  await expect(
    page.getByText('No matching activity in the published data.'),
  ).toBeVisible()
})
