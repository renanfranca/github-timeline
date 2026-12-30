import { expect, test, type Page } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'
import { contextLanguages } from './support/context-text'
import { monthRows } from './support/feed-rows'
import { rowOf } from './support/inline-context-data'
import { queryOf } from './support/page-state'
import { languages } from './support/site-text'

const project = monthRows('2026-12', 2)
const other = monthRows('2026-11', 2).map((row) => ({
  ...row,
  repository: { id: 43, name: 'example/other' },
  url: row.url.replace('example/project', 'example/other'),
}))
const subjectsOf = (rows: { subject: string }[]) => rows.map(({ subject }) => subject)

for (const text of contextLanguages) {
  const { clearFilters } = languages.find(({ locale }) => locale === text.locale)!

  async function openRowsOfBoth(page: Page) {
    await fixtureData(page, undefined, { '2026-12': project, '2026-11': other })
    await page.goto(text.home)
    return page.locator('.event-row .event-title a')
  }

  async function showOnlyRepositoryOf(page: Page, { subject }: { subject: string }) {
    const row = rowOf(page, subject)
    await row.getByRole('button', { name: text.cardButton }).click()
    await row.getByRole('link', { name: text.onlyThisRepository }).click()
  }

  test(`each card in turn shows only the rows of its repository in ${text.locale}`, async ({
    page,
  }) => {
    const rows = await openRowsOfBoth(page)

    await showOnlyRepositoryOf(page, other[0])
    await expect(rows).toHaveText(subjectsOf(other))
    expect(queryOf(page)).toBe('?repo=example%2Fother')

    await page.getByRole('button', { name: clearFilters }).click()
    await expect(rows).toHaveText(subjectsOf([...project, ...other]))

    await showOnlyRepositoryOf(page, project[0])
    await expect(rows).toHaveText(subjectsOf(project))
    expect(queryOf(page)).toBe('?repo=example%2Fproject')
  })

  test(`one Back after showing only a repository restores every row in ${text.locale}`, async ({
    page,
  }) => {
    const rows = await openRowsOfBoth(page)
    await showOnlyRepositoryOf(page, other[0])
    await expect(rows).toHaveText(subjectsOf(other))

    await page.goBack()

    await expect(rows).toHaveText(subjectsOf([...project, ...other]))
    expect(queryOf(page)).toBe('')
  })
}
