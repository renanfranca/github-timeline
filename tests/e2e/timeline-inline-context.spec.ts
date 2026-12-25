import { expect, test } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'
import { type TimelineEvent } from '../../src/timeline/events'
import { row, prOpen, details, repositories, months, dataRequests, rowOf } from './support/inline-context-data'

for (const locale of ['en', 'pt'] as const) {
  const pt = locale === 'pt'
  const home = pt ? 'pt/' : './'

  test(`expands details of rows in different months by keyboard without moving focus, scroll or URL in ${locale}`, async ({ page }) => {
    await fixtureData(page, undefined, months, { details, repositories })
    const requests = dataRequests(page)
    await page.goto(home)
    const december = rowOf(page, 'December change')
    const november = rowOf(page, 'Add timeline')
    await expect(november).toBeVisible()
    const decemberButton = december.getByRole('button', { name: new RegExp('^' + (pt ? 'Detalhes' : 'Details') + '.*December change') })
    const novemberButton = november.getByRole('button', { name: new RegExp('^' + (pt ? 'Detalhes' : 'Details') + '.*Add timeline') })
    await expect(decemberButton).toHaveAttribute('aria-expanded', 'false')
    expect(requests.filter(path => path.startsWith('details/'))).toEqual([])

    const url = page.url()
    const scrollY = () => page.evaluate(() => window.scrollY)
    await decemberButton.focus()
    let scroll = await scrollY()
    await page.keyboard.press('Enter')
    await expect(december.getByText('December description')).toBeVisible()
    await expect(decemberButton).toHaveAttribute('aria-expanded', 'true')
    await expect(decemberButton).toBeFocused()
    expect(await scrollY()).toBe(scroll)
    await novemberButton.focus()
    scroll = await scrollY()
    await page.keyboard.press('Space')
    const region = november.locator('.event-detail')
    await expect(region.locator('strong')).toHaveText('timeline')
    await expect(region).toContainText(pt ? 'Descrição do PR' : 'PR description')
    await expect(region).toContainText(pt ? 'Capturado em 30 de nov. de 2026' : 'Captured on Nov 30, 2026')
    await expect(region.getByRole('link', { name: pt ? 'Ver no GitHub' : 'View on GitHub' })).toHaveAttribute('href', prOpen.url)
    await expect(novemberButton).toBeFocused()
    expect(await scrollY()).toBe(scroll)
    expect(page.url()).toBe(url)

    await page.keyboard.press('Enter')
    await expect(region).toHaveCount(0)
    await expect(december.getByText('December description')).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(region).toBeVisible()
    expect(requests.filter(path => path.startsWith('details/')).sort()).toEqual(['details/2026/2026-11.json', 'details/2026/2026-12.json'])
    const box = await region.boundingBox()
    const rowBox = await november.boundingBox()
    expect(box!.y).toBeGreaterThan(rowBox!.y)
    expect(await region.evaluate(element => element.closest('li')?.classList.contains('event-row'))).toBe(true)
  })

  test(`shows a localized announced error with Retry when details fail in ${locale}`, async ({ page }) => {
    await fixtureData(page, undefined, months, { details, repositories })
    let failures = 1
    await page.route('**/data/details/2026/2026-11.json', async route => {
      if (failures-- > 0) await route.fulfill({ status: 503 })
      else await route.fallback()
    })
    await page.goto(home)
    const november = rowOf(page, 'Add timeline')
    await november.getByRole('button', { name: new RegExp('^' + (pt ? 'Detalhes' : 'Details')) }).click()
    const status = november.locator('.event-detail [role="status"]')
    await expect(status).toContainText(pt ? 'Não foi possível carregar os detalhes.' : 'Could not load the details.')
    await expect(status).toHaveAttribute('aria-live', 'polite')
    await rowOf(page, 'December change').getByRole('button', { name: new RegExp('^' + (pt ? 'Detalhes' : 'Details')) }).click()
    await expect(page.getByText('December description')).toBeVisible()
    await november.getByRole('button', { name: pt ? 'Tentar novamente' : 'Retry' }).click()
    await expect(november.locator('.event-detail strong')).toHaveText('timeline')
  })

  test(`names the detail region after the row kind while its details fail in ${locale}`, async ({ page }) => {
    const sha = 'c'.repeat(40)
    const commitRow = row({ id: 'repo:42:commit:' + sha, type: 'commit', resource: { sha }, subject: 'Fix the cursor', url: 'https://github.com/example/project/commit/' + sha, timestamp: '2026-11-29T09:00:00Z', localDate: '2026-11-29' } as Partial<TimelineEvent>)
    const withCommit = { ...months, '2026-11': [...months['2026-11'], commitRow] }
    const commitDetails = { ...details, '2026-11': [...details['2026-11'], { id: commitRow.id, kind: 'commit' as const, text: 'Fix the cursor', capturedAt: '2026-11-30T10:00:00Z' }] }
    await fixtureData(page, undefined, withCommit, { details: commitDetails, repositories })
    await page.route('**/data/details/2026/2026-11.json', route => route.fulfill({ status: 503 }))
    await page.goto(home)

    const commit = rowOf(page, 'Fix the cursor')
    await commit.getByRole('button', { name: new RegExp('^' + (pt ? 'Detalhes' : 'Details')) }).click()

    await expect(commit.getByRole('button', { name: pt ? 'Tentar novamente' : 'Retry' })).toBeVisible()
    await expect(commit.getByRole('region', { name: pt ? 'Mensagem do commit' : 'Commit message' })).toBeVisible()
    await expect(page.getByRole('region', { name: pt ? 'Descrição do PR' : 'PR description' })).toHaveCount(0)
  })

  test(`opens repository cards for each metadata case and closes them with Escape in ${locale}`, async ({ page }) => {
    await fixtureData(page, undefined, months, { details, repositories })
    const requests = dataRequests(page)
    await page.goto(home)
    const open = async (subject: string, name: string) => {
      const target = rowOf(page, subject)
      const button = target.getByRole('button', { name: new RegExp('^' + name.replace('/', '\\/')) })
      await expect(button).toHaveText(name)
      await expect(button).toHaveAccessibleName(new RegExp(pt ? 'informações do repositório' : 'repository information'))
      await button.click()
      await expect(button).toHaveAttribute('aria-expanded', 'true')
      return { card: target.locator('.repository-card'), button }
    }

    const full = await open('Add timeline', 'example/project')
    await expect(full.card).toContainText('Timeline project')
    await expect(full.card).toContainText('TypeScript')
    await expect(full.card).toContainText('timeline')
    await expect(full.card).toContainText('vue')
    await expect(full.card).toContainText(pt ? '1.234' : '1,234')
    await expect(full.card).toContainText(pt ? 'Informações do repositório de 19 de dez. de 2026' : 'Repository information from Dec 19, 2026')
    await expect(full.card.getByRole('link', { name: pt ? 'Abrir no GitHub' : 'Open on GitHub' })).toHaveAttribute('href', 'https://github.com/example/project')

    const noDescription = await open('Long text', 'example/nodesc')
    await expect(noDescription.card).toContainText(pt ? 'Sem descrição' : 'No description')
    const missing = await open('Hostile text', 'example/nometa')
    await expect(missing.card).toContainText(pt ? 'Informações do repositório indisponíveis' : 'Repository information unavailable')
    const unavailable = await open('December change', 'example/unavailable')
    await expect(unavailable.card).toContainText(pt ? 'Informações do repositório indisponíveis' : 'Repository information unavailable')
    await expect(unavailable.card.getByRole('link', { name: pt ? 'Abrir no GitHub' : 'Open on GitHub' })).toHaveCount(0)
    await expect(unavailable.card.getByRole('link', { name: pt ? 'Ver só este repositório' : 'Show only this repository' })).toBeVisible()
    await expect(full.card).toBeVisible()

    await unavailable.card.getByRole('link', { name: pt ? 'Ver só este repositório' : 'Show only this repository' }).focus()
    await page.keyboard.press('Escape')
    await expect(unavailable.card).toHaveCount(0)
    await expect(unavailable.button).toBeFocused()
    await expect(unavailable.button).toHaveAttribute('aria-expanded', 'false')
    expect(requests.filter(path => path === 'repositories.json')).toHaveLength(1)
  })
}
