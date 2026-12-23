import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'
import { opening } from '../fixtures/activity'
import type { TimelineEvent } from '../../src/timeline/events'
import type { Detail, RepositoryEntry } from '../../src/timeline/dataset'

const row = (overrides: Partial<TimelineEvent>) => opening(overrides as Partial<TimelineEvent>)
const prOpen = row({ id: 'repo:42:pr_opened:7', subject: 'Add timeline', timestamp: '2026-11-30T12:00:00Z', localDate: '2026-11-30' })
const pushRow = row({ id: 'event:500', type: 'push', resource: { ref: 'refs/heads/main' }, subject: 'refs/heads/main', url: 'https://github.com/example/project', timestamp: '2026-11-30T11:00:00Z', localDate: '2026-11-30' } as Partial<TimelineEvent>)
const foreignMerge = row({ id: 'repo:42:pr_merged:8', type: 'pr_merged', resource: { number: 8 }, subject: 'Merge of a maintainer PR', url: 'https://github.com/example/project/pull/8', timestamp: '2026-11-30T10:00:00Z', localDate: '2026-11-30' })
const plainPr = row({ id: 'repo:42:pr_opened:9', resource: { number: 9 }, subject: 'No captured text', url: 'https://github.com/example/project/pull/9', timestamp: '2026-11-29T12:00:00Z', localDate: '2026-11-29' })
const reviewComment = row({ id: 'repo:43:review_comment:601', type: 'review_comment', resource: { number: 3, id: 601 }, repository: { id: 43, name: 'example/other' }, url: 'https://github.com/example/other/pull/3#discussion_r601', subject: 'Review thread', timestamp: '2026-11-29T10:00:00Z', localDate: '2026-11-29' } as Partial<TimelineEvent>)
const decemberPr = row({ id: 'repo:44:pr_opened:1', resource: { number: 1 }, repository: { id: 44, name: 'example/unavailable' }, url: 'https://github.com/example/unavailable/pull/1', subject: 'December change', timestamp: '2026-12-01T12:00:00Z', localDate: '2026-12-01' })
const hostileRow = row({ id: 'repo:45:issue_opened:2', type: 'issue_opened', resource: { number: 2 }, repository: { id: 45, name: 'example/nometa' }, url: 'https://github.com/example/nometa/issues/2', subject: 'Hostile text', timestamp: '2026-12-02T12:00:00Z', localDate: '2026-12-02' })
const longRow = row({ id: 'repo:46:pr_opened:5', resource: { number: 5 }, repository: { id: 46, name: 'example/nodesc' }, url: 'https://github.com/example/nodesc/pull/5', subject: 'Long text', timestamp: '2026-12-03T12:00:00Z', localDate: '2026-12-03' })

const hostile = [
  '<script>window.hacked = true</script>', '', '<img src="https://example.com/x.png" onerror="window.hacked = true">', '',
  '![diagram](https://example.com/diagram.png)', '', '[safe](https://example.com/safe) [bad](javascript:window.hacked=true) [plain](http://example.com)', '',
  '| column | other |', '| ------ | ----- |', '| ' + 'wide '.repeat(60) + '| x |', '', '```', 'const line = "' + 'y'.repeat(400) + '"', '```',
].join('\n')
const details: Record<string, Detail[]> = {
  '2026-11': [
    { id: prOpen.id, kind: 'pr', text: 'Adds the **timeline** view.', capturedAt: '2026-11-30T15:00:00Z' },
    { id: reviewComment.id, kind: 'review_comment', text: 'Rename this variable.', capturedAt: '2026-11-30T03:30:00Z', path: 'src/app.ts', line: 12 },
  ],
  '2026-12': [
    { id: decemberPr.id, kind: 'pr', text: 'December description', capturedAt: '2026-12-01T13:00:00Z' },
    { id: hostileRow.id, kind: 'issue', text: hostile, capturedAt: '2026-12-02T13:00:00Z' },
    { id: longRow.id, kind: 'pr', text: 'Start of a long description', truncated: true, capturedAt: '2026-12-03T13:00:00Z' },
  ],
}
const repositories: RepositoryEntry[] = [
  { id: 42, names: ['example/project'], fullName: 'example/project', description: 'Timeline project', language: 'TypeScript', topics: ['timeline', 'vue'], stars: 1234, collectedAt: '2026-12-20T02:00:00Z', url: 'https://github.com/example/project' },
  { id: 43, names: ['example/other'], fullName: 'example/other', description: 'Other project', language: null, topics: [], stars: 3, collectedAt: '2026-12-20T12:00:00Z', url: 'https://github.com/example/other' },
  { id: 44, names: ['example/unavailable'], unavailable: true },
  { id: 46, names: ['example/nodesc'], fullName: 'example/nodesc', description: null, language: 'Go', topics: [], stars: 0, collectedAt: '2026-12-20T12:00:00Z', url: 'https://github.com/example/nodesc' },
]
const months = { '2026-12': [longRow, hostileRow, decemberPr], '2026-11': [prOpen, pushRow, foreignMerge, plainPr, reviewComment] }

function dataRequests(page: Page) {
  const requests: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.includes('/data/')) requests.push(path.split('/data/')[1])
  })
  return requests
}
const rowOf = (page: Page, subject: string) => page.locator('.event-row').filter({ has: page.getByRole('link', { name: subject, exact: true }) })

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

test('keeps open rows, focus and position while the next batch loads, without duplicate detail requests', async ({ page }) => {
  const many = Array.from({ length: 45 }, (_, index) => row({
    id: 'repo:42:pr_opened:' + (100 + index), resource: { number: 100 + index }, subject: 'Batch row ' + index,
    url: 'https://github.com/example/project/pull/' + (100 + index), timestamp: '2026-12-10T12:' + String(59 - index).padStart(2, '0') + ':00Z', localDate: '2026-12-10',
  }))
  const batchDetails = { '2026-12': many.map(item => ({ id: item.id, kind: 'pr' as const, text: 'Text for ' + item.subject, capturedAt: '2026-12-10T13:00:00Z' })).sort((a, b) => a.id < b.id ? -1 : 1) }
  await fixtureData(page, undefined, { '2026-12': many }, { details: batchDetails, repositories })
  const requests = dataRequests(page)
  await page.goto('./')
  const first = rowOf(page, 'Batch row 0')
  const button = first.getByRole('button', { name: /^Details/ })
  await button.click()
  await expect(first.getByText('Text for Batch row 0')).toBeVisible()
  const top = await first.evaluate(element => element.getBoundingClientRect().top + window.scrollY)
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await expect(page.locator('.event-row')).toHaveCount(45)
  await expect(first.getByText('Text for Batch row 0')).toBeAttached()
  await expect(button).toBeFocused()
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  expect(await first.evaluate(element => element.getBoundingClientRect().top + window.scrollY)).toBe(top)
  await rowOf(page, 'Batch row 40').getByRole('button', { name: /^Details/ }).click()
  await expect(page.getByText('Text for Batch row 40')).toBeVisible()
  expect(requests.filter(path => path.startsWith('details/'))).toEqual(['details/2026/2026-12.json'])
})

test('shows no Details button for rows without captured detail, pushes and merges of PRs by others, while their cards work', async ({ page }) => {
  await fixtureData(page, undefined, months, { details, repositories })
  await page.goto('./?month=2026-11')
  for (const subject of ['refs/heads/main', 'Merge of a maintainer PR', 'No captured text']) {
    const target = rowOf(page, subject)
    await expect(target).toBeVisible()
    await expect(target.getByRole('button', { name: /^Details/ })).toHaveCount(0)
  }
  const merge = rowOf(page, 'Merge of a maintainer PR')
  await merge.getByRole('button', { name: /^example\/project/ }).click()
  await expect(merge.locator('.repository-card')).toContainText('Timeline project')
})

test('renders hostile detail text inertly within a 360 px page and links truncated text to GitHub', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await fixtureData(page, undefined, months, { details, repositories })
  await page.goto('./')
  const target = rowOf(page, 'Hostile text')
  await target.getByRole('button', { name: /^Details/ }).click()
  const region = target.locator('.event-detail')
  await expect(region.locator('table')).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { hacked?: boolean }).hacked)).toBeUndefined()
  await expect(region.locator('img, script')).toHaveCount(0)
  await expect(region.getByRole('link', { name: 'diagram' })).toHaveAttribute('href', 'https://example.com/diagram.png')
  await expect(region.getByRole('link', { name: 'safe' })).toHaveAttribute('rel', 'nofollow ugc noopener noreferrer')
  await expect(region.getByRole('link', { name: 'bad' })).toHaveCount(0)
  await expect(region.getByRole('link', { name: 'plain' })).toHaveCount(0)
  await expect(region).toContainText('<script>window.hacked = true</script>')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
  expect(await region.locator('pre').evaluate(element => element.parentElement!.scrollWidth > element.parentElement!.clientWidth)).toBe(true)

  const long = rowOf(page, 'Long text')
  await long.getByRole('button', { name: /^Details/ }).click()
  await expect(long.getByRole('link', { name: 'Continue reading on GitHub' })).toHaveAttribute('href', longRow.url)
})

test('labels a review comment with its file path and line and links to the comment anchor', async ({ page }) => {
  await fixtureData(page, undefined, months, { details, repositories })
  await page.goto('pt/?month=2026-11')
  const target = rowOf(page, 'Review thread')
  await target.getByRole('button', { name: /^Detalhes/ }).click()
  const region = target.locator('.event-detail')
  await expect(region).toContainText('src/app.ts:12')
  await expect(region).toContainText('Capturado em 30 de nov. de 2026')
  await expect(region.getByRole('link', { name: 'Ver no GitHub' })).toHaveAttribute('href', reviewComment.url)
})

test('filters to the card repository while keeping the active type and search', async ({ page }) => {
  await fixtureData(page, undefined, months, { details, repositories })
  await page.goto('./?type=all&q=e')
  const target = rowOf(page, 'Review thread')
  await target.getByRole('button', { name: /^example\/other/ }).click()
  await target.getByRole('link', { name: 'Show only this repository' }).click()
  await expect.poll(() => new URL(page.url()).searchParams.get('repo')).toBe('example/other')
  const params = new URL(page.url()).searchParams
  expect([params.get('type'), params.get('q')]).toEqual(['all', 'e'])
  await expect(page.locator('.event-row .event-title a')).toHaveText(['Review thread'])
})

test('shows the unsupported version diagnostic and requests no monthly data', async ({ page }) => {
  await fixtureData(page, undefined, months, { details, repositories, version: 3 })
  const requests = dataRequests(page)
  await page.goto('pt/')
  await expect(page.getByRole('status').filter({ hasText: 'Esta página não suporta a versão dos dados publicados. Recarregue a página mais tarde.' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Tentar novamente' })).toHaveCount(0)
  expect(requests).toEqual(['manifest.json'])
})

test('does not search detail text', async ({ page }) => {
  await fixtureData(page, undefined, months, { details, repositories })
  await page.goto('./?q=December%20description')
  await expect(page.getByText('No matching activity in the published data.')).toBeVisible()
})
