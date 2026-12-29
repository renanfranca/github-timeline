import { expect, test } from '@playwright/test'
import { fixtureData, monthlyRequests } from '../fixtures/browser-data'
import { opening } from '../fixtures/activity'
import { acceptedPR } from './support/activity-filters'
import { filterControls } from './support/filter-focus'
import { queryOf } from './support/page-state'
import { seedSubjects } from './support/seed-feed'
import { languages } from './support/site-text'

test('a specific activity selection combines with period, repository and title when submitted with Enter', async ({
  page,
}) => {
  const matching = acceptedPR(201, '2026-11', { subject: 'Seed change' })
  const otherTitle = acceptedPR(202, '2026-11', { subject: 'Different change' })
  const otherRepo = acceptedPR(203, '2026-11', {
    subject: 'Seed change',
    repository: { name: 'example/project-extra' },
    url: 'https://github.com/example/project-extra/pull/203',
  })
  const otherMonth = acceptedPR(204, '2026-12', { subject: 'Seed change' })
  const otherMerge = opening({
    id: 'own-merge-205',
    type: 'pr_merged',
    resource: { number: 205 },
    url: 'https://github.com/example/project/pull/205',
    subject: 'Seed change',
  })
  await fixtureData(page, undefined, {
    '2026-12': [otherMonth],
    '2026-11': [otherMerge, matching, otherTitle, otherRepo],
  })
  await page.goto('pt/')
  const links = page.locator('.event-row a')
  await expect(links).toHaveCount(5)
  await page.getByRole('button', { name: 'Filtros', exact: true }).click()
  await page.getByRole('combobox', { name: 'Período', exact: true }).selectOption('month')
  await page.getByLabel('Mês', { exact: true }).fill('2026-11')
  await page.getByLabel('Repositório', { exact: true }).fill('EXAMPLE/PROJECT')
  await page.getByLabel('Tipo de atividade', { exact: true }).click()
  await page.getByRole('radio', { name: 'PR aceito', exact: true }).check()
  const search = page.getByLabel('Buscar títulos')
  await search.fill('SEED')
  await expect(links).toHaveCount(5)
  await search.press('Enter')

  const query = '?month=2026-11&type=pr_accepted&repo=EXAMPLE%2FPROJECT&q=SEED'
  await expect(links).toHaveCount(1)
  await expect(links).toHaveAttribute('href', matching.url)
  await expect(page.getByRole('button', { name: 'Filtros', exact: true })).toContainText(
    'PR aceito · 2026-11 · EXAMPLE/PROJECT',
  )
  await expect(
    page.getByRole('button', { name: 'Filtros', exact: true }),
  ).toHaveAttribute('aria-expanded', 'false')
  expect(new URL(page.url()).search).toBe(query)
  await page.reload()
  await expect(links).toHaveAttribute('href', matching.url)
  expect(new URL(page.url()).search).toBe(query)
})

for (const text of languages) {
  test(`empty activity categories remain selectable in ${text.locale}`, async ({
    page,
  }) => {
    const requests = monthlyRequests(page)
    const controls = filterControls(page, text)
    const approved = controls.radio(text.approved)
    await fixtureData(page)

    await page.goto(text.home + '?type=review_approved')

    await expect(page.getByText(text.noMatch)).toBeVisible()
    await expect(page.getByText(text.endOfResults)).toBeVisible()
    await expect(page.locator('.event-row')).toHaveCount(0)
    expect(requests).toEqual([
      '2026/2026-12.json',
      '2026/2026-11.json',
      '2026/2026-10.json',
    ])
    await controls.outer.click()
    await controls.picker.click()
    await expect(approved).toBeChecked()
    await expect(approved).toBeEnabled()
  })

  for (const invalid of ['type=pr_approval', 'type=pr_accepted&type=pr_merged_by_me']) {
    test(`the invalid link ?${invalid} recovers in ${text.locale}`, async ({ page }) => {
      await fixtureData(page)

      await page.goto(text.home + '?' + invalid)

      await expect(page.getByText(text.invalidSelection)).toBeVisible()
      await page.getByRole('button', { name: text.resetSelection }).click()
      await expect(page.locator('.event-row a')).toHaveText(seedSubjects)
      expect(queryOf(page)).toBe('')
    })
  }
}
