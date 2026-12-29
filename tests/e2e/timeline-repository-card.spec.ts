import { expect, test, type Page } from '@playwright/test'
import { contextLanguages } from './support/context-text'
import { rowOf } from './support/inline-context-data'
import { publishContext } from './support/inline-context-texts'
import { dataRequests } from './support/page-state'

const cardOf = (page: Page, subject: string, repository: string) => {
  const row = rowOf(page, subject)
  return {
    card: row.locator('.repository-card'),
    button: row.getByRole('button', { name: new RegExp('^' + repository) }),
  }
}

for (const text of contextLanguages) {
  test(`a repository card shows the captured information in ${text.locale}`, async ({
    page,
  }) => {
    await publishContext(page)
    await page.goto(text.home)
    const { button, card } = cardOf(page, 'Add timeline', 'example/project')

    await expect(button).toHaveText('example/project')
    await expect(button).toHaveAccessibleName(text.cardButton)
    await button.click()

    await expect(button).toHaveAttribute('aria-expanded', 'true')
    await expect(card).toContainText('Timeline project')
    await expect(card).toContainText('TypeScript')
    await expect(card).toContainText('timeline')
    await expect(card).toContainText('vue')
    await expect(card).toContainText(text.stars)
    await expect(card).toContainText(text.collected)
    await expect(card.getByRole('link', { name: text.openOnGithub })).toHaveAttribute(
      'href',
      'https://github.com/example/project',
    )
  })

  const incomplete = [
    { subject: 'Long text', repository: 'example/nodesc', shown: text.noDescription },
    { subject: 'Hostile text', repository: 'example/nometa', shown: text.unavailable },
    {
      subject: 'December change',
      repository: 'example/unavailable',
      shown: text.unavailable,
    },
  ]

  for (const { subject, repository, shown } of incomplete) {
    test(`the card of ${repository} says "${shown}" in ${text.locale}`, async ({
      page,
    }) => {
      await publishContext(page)
      await page.goto(text.home)
      const { button, card } = cardOf(page, subject, repository)

      await expect(button).toHaveText(repository)
      await expect(button).toHaveAccessibleName(text.cardButton)
      await button.click()

      await expect(button).toHaveAttribute('aria-expanded', 'true')
      await expect(card).toContainText(shown)
    })
  }

  test(`the card of an unavailable repository links only to its own rows in ${text.locale}`, async ({
    page,
  }) => {
    await publishContext(page)
    await page.goto(text.home)
    const { button, card } = cardOf(page, 'December change', 'example/unavailable')

    await button.click()

    await expect(card.getByRole('link', { name: text.onlyThisRepository })).toBeVisible()
    await expect(card.getByRole('link', { name: text.openOnGithub })).toHaveCount(0)
  })

  test(`Escape closes only the card that has the focus in ${text.locale}`, async ({
    page,
  }) => {
    await publishContext(page)
    const requests = dataRequests(page)
    await page.goto(text.home)
    const full = cardOf(page, 'Add timeline', 'example/project')
    const unavailable = cardOf(page, 'December change', 'example/unavailable')
    await full.button.click()
    await unavailable.button.click()

    await expect(full.card).toBeVisible()
    await unavailable.card.getByRole('link', { name: text.onlyThisRepository }).focus()
    await page.keyboard.press('Escape')

    await expect(unavailable.card).toHaveCount(0)
    await expect(full.card).toBeVisible()
    await expect(unavailable.button).toBeFocused()
    await expect(unavailable.button).toHaveAttribute('aria-expanded', 'false')
    expect(requests.filter((path) => path === 'repositories.json')).toHaveLength(1)
  })
}
