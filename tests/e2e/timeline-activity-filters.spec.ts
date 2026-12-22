import { expect, test, type Page } from '@playwright/test'
import { fixtureData } from '../fixtures/browser-data'
import { opening } from '../fixtures/activity'
import type { TimelineEvent } from '../../src/timeline/events'

function acceptedPR(number: number, month: string, overrides: Partial<Pick<TimelineEvent, 'subject' | 'repository' | 'url'>> = {}) {
  return opening({
    id: 'accepted-' + number, type: 'pr_merged', relationship: 'accepted_pr',
    actor: { id: 9, login: 'maintainer' }, author: { id: 6011616, login: 'renanfranca' },
    timestamp: month + '-15T12:00:00Z', localDate: month + '-15',
    resource: { number }, sourceRefs: [{ source: 'rest-search', id: 'pr:' + number + ':merged' }],
    url: 'https://github.com/example/project/pull/' + number, subject: 'Accepted PR ' + number,
    ...overrides,
  })
}

function monthlyRequests(page: Page) {
  const requests: string[] = []
  page.on('request', request => {
    if (/\/data\/\d{4}\//.test(request.url())) requests.push(new URL(request.url()).pathname.split('/data/')[1])
  })
  return requests
}

const groups = [
  { names: ['Overview', 'Visão geral'], options: [
    ['', 'My contributions', 'Minhas contribuições'], ['all', 'All actions', 'Todas as ações'],
  ] },
  { names: ['Pull requests', 'Pull requests'], options: [
    ['pr_opened', 'PR opened', 'PR aberto'], ['pr_merged', 'All merged PRs', 'Todos os PRs mesclados'],
    ['pr_merged_by_me', 'PR merged by me', 'PR mesclado por mim'], ['pr_accepted', 'PR accepted', 'PR aceito'],
    ['pr_closed', 'PR closed', 'PR fechado'], ['pr_reopened', 'PR reopened', 'PR reaberto'],
  ] },
  { names: ['Code reviews', 'Revisões de código'], options: [
    ['review', 'All submitted reviews', 'Todas as revisões enviadas'], ['review_comment', 'Review comment', 'Comentário de revisão'],
    ['review_approved', 'Review approved', 'Revisão aprovada'], ['review_changes_requested', 'Changes requested', 'Alterações solicitadas'],
    ['review_commented', 'Review commented', 'Revisão comentada'], ['review_dismissed', 'Review dismissed', 'Revisão dispensada'],
  ] },
  { names: ['Issues and conversations', 'Issues e conversas'], options: [
    ['issue_opened', 'Issue opened', 'Issue aberta'], ['issue_closed', 'Issue closed', 'Issue fechada'],
    ['issue_reopened', 'Issue reopened', 'Issue reaberta'], ['issue_comment', 'Conversation comment', 'Comentário na conversa'],
  ] },
  { names: ['Commits, pushes and releases', 'Commits, pushes e releases'], options: [
    ['commit', 'Commit authored', 'Commit criado'], ['push', 'Push', 'Push'], ['release', 'Release', 'Release'],
  ] },
  { names: ['Repositories, branches and tags', 'Repositórios, branches e tags'], options: [
    ['ref_created', 'All refs created', 'Referências criadas (todas)'], ['ref_deleted', 'All refs deleted', 'Referências excluídas (todas)'],
    ['repository_created', 'Repository created', 'Repositório criado'], ['repository_deleted', 'Repository deleted', 'Repositório excluído'],
    ['branch_created', 'Branch created', 'Branch criada'], ['branch_deleted', 'Branch deleted', 'Branch excluída'],
    ['tag_created', 'Tag created', 'Tag criada'], ['tag_deleted', 'Tag deleted', 'Tag excluída'],
  ] },
  { names: ['Stars and forks', 'Stars e forks'], options: [
    ['star', 'Star', 'Star'], ['fork', 'Fork', 'Fork'],
  ] },
] as const

for (const locale of ['en', 'pt'] as const) {
  test(`grouped activity drafts are keyboard operable and apply only on submission in ${locale}`, async ({ page }, testInfo) => {
    const pt = locale === 'pt'
    const route = pt ? 'pt/' : './'
    const standard = pt ? 'Minhas contribuições' : 'My contributions'
    const accepted = pt ? 'PR aceito' : 'PR accepted'
    const outer = page.getByRole('button', { name: pt ? 'Filtros' : 'Filters', exact: true })
    const picker = page.getByLabel(pt ? 'Tipo de atividade' : 'Activity type', { exact: true })
    const radios = page.getByRole('radio')
    const rows = page.locator('.event-row a')
    const requests: string[] = []
    await fixtureData(page)
    page.on('request', request => {
      if (request.url().includes('/data/')) requests.push(request.url())
    })
    await page.goto(route)
    await expect(rows).toHaveText(['December activity', 'Seed acceptance', 'Seed opening'])
    await expect(page.getByText(pt ? 'Fim dos resultados disponíveis.' : 'End of available results.')).toBeVisible()
    const before = [...requests]
    const url = page.url()

    await expect(outer).toContainText(standard)
    await outer.focus()
    await page.keyboard.press('Enter')
    await expect(picker).toContainText(standard)
    await expect(radios).toHaveCount(0)
    await picker.focus()
    await page.keyboard.press('Space')
    await expect(radios).toHaveCount(31)
    for (const group of groups) {
      const fieldset = page.getByRole('group', { name: group.names[pt ? 1 : 0], exact: true })
      await expect(fieldset).toBeVisible()
      expect(await fieldset.getByRole('radio').evaluateAll(inputs => inputs.map(input => {
        const radio = input as HTMLInputElement
        return [radio.value, radio.labels?.[0]?.textContent?.trim()]
      }))).toEqual(group.options.map(option => [option[0], option[pt ? 2 : 1]]))
    }
    expect(await radios.evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value))).toEqual(groups.flatMap(group => group.options.map(option => option[0])))
    await expect(page.getByRole('radio', { name: standard, exact: true })).toBeChecked()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth))
    const first = await page.getByRole('group', { name: groups[0].names[pt ? 1 : 0], exact: true }).boundingBox()
    const fourth = await page.getByRole('group', { name: groups[3].names[pt ? 1 : 0], exact: true }).boundingBox()
    if (testInfo.project.name === 'desktop') {
      expect(fourth!.x).toBeGreaterThan(first!.x)
      expect(fourth!.y).toBe(first!.y)
    } else {
      expect(fourth!.x).toBe(first!.x)
      expect(fourth!.y).toBeGreaterThan(first!.y)
    }

    const mergedByMe = page.getByRole('radio', { name: pt ? 'PR mesclado por mim' : 'PR merged by me', exact: true })
    await mergedByMe.check()
    await mergedByMe.focus()
    await page.keyboard.press('ArrowRight')
    const selected = page.getByRole('radio', { name: accepted, exact: true })
    await expect(selected).toBeFocused()
    await expect(selected).toBeChecked()
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(1)
    await expect(picker).toContainText(accepted)
    expect(await selected.evaluate(input => getComputedStyle(input).outlineStyle)).not.toBe('none')
    await expect(outer).toContainText(standard)
    await picker.focus()
    await page.keyboard.press('Enter')
    await expect(radios).toHaveCount(0)
    await expect(picker).toContainText(accepted)
    await picker.press('Enter')
    await expect(selected).toBeChecked()
    await outer.press('Space')
    await expect(picker).toBeHidden()
    await outer.press('Enter')
    await expect(picker).toContainText(accepted)
    await expect(radios).toHaveCount(0)
    await picker.press('Enter')
    await expect(selected).toBeChecked()
    await expect(rows).toHaveText(['December activity', 'Seed acceptance', 'Seed opening'])
    expect(page.url()).toBe(url)
    expect(requests).toEqual(before)
    await page.screenshot({ path: testInfo.outputPath('grouped-light.png'), fullPage: true })

    await page.getByRole('button', { name: pt ? 'Buscar' : 'Search', exact: true }).click()
    await expect(rows).toHaveText(['Seed acceptance'])
    expect(new URL(page.url()).search).toBe('?type=pr_accepted')
    await expect(outer).toContainText(accepted)
    await expect(outer).toHaveAttribute('aria-expanded', 'false')
    await expect(picker).toBeHidden()
    await page.screenshot({ path: testInfo.outputPath('accepted-light.png'), fullPage: true })
    await outer.click()
    await expect(picker).toContainText(accepted)
    await expect(radios).toHaveCount(0)
    await picker.click()
    await expect(selected).toBeChecked()
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(1)

    await page.getByRole('button', { name: pt ? 'Limpar filtros' : 'Clear filters', exact: true }).click()
    await expect(rows).toHaveText(['December activity', 'Seed acceptance', 'Seed opening'])
    expect(new URL(page.url()).search).toBe('')
    await expect(outer).toHaveAttribute('aria-expanded', 'false')
    await expect(picker).toBeHidden()
    await outer.click()
    await expect(picker).toContainText(standard)
    await expect(radios).toHaveCount(0)
    await picker.click()
    await expect(page.getByRole('radio', { name: standard, exact: true })).toBeChecked()
  })
}

test('aggregate and specific merge links restore exact rows, labels and selection across navigation', async ({ page }) => {
  const accepted = acceptedPR(101, '2026-11', { subject: 'Seed change' })
  const opened = opening({
    id: 'opened-101', resource: { number: 101 }, url: accepted.url, subject: accepted.subject,
    timestamp: '2026-11-14T12:00:00Z', localDate: '2026-11-14',
  })
  const merged = opening({
    id: 'own-merge', type: 'pr_merged', resource: { number: 102 }, url: 'https://github.com/example/project/pull/102',
    subject: 'Other merge', timestamp: '2026-12-15T12:00:00Z', localDate: '2026-12-15',
  })
  await fixtureData(page, undefined, { '2026-12': [merged], '2026-11': [accepted, opened] })
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const requests = monthlyRequests(page)
  const rows = page.locator('.event-row')
  const links = rows.locator('a')
  const filters = page.getByRole('button', { name: 'Filters', exact: true })
  const picker = page.getByLabel('Activity type', { exact: true })

  await page.goto('./?type=pr_merged')
  await expect(links).toHaveText(['Other merge', 'Seed change'])
  await expect(rows.locator('strong')).toHaveText(['PR merged', 'PR accepted'])
  await expect(filters).toContainText('All merged PRs')
  expect(await links.evaluateAll(items => items.map(item => item.getAttribute('href')))).toEqual([merged.url, accepted.url])

  const start = requests.length
  await page.goto('./?type=pr_accepted')
  await expect(links).toHaveText(['Seed change'])
  await expect(rows.locator('strong')).toHaveText(['PR accepted'])
  await expect(rows).toContainText('@maintainer')
  await expect(links).toHaveAttribute('href', accepted.url)
  await expect(filters).toContainText('PR accepted')
  expect(new URL(page.url()).search).toBe('?type=pr_accepted')
  expect(requests.slice(start)).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  await page.reload()
  await expect(links).toHaveText(['Seed change'])
  await expect(filters).toHaveAttribute('aria-expanded', 'false')
  await filters.click()
  await expect(picker).toContainText('PR accepted')
  await picker.click()
  await expect(page.getByRole('radio', { name: 'PR accepted', exact: true })).toBeChecked()
  await page.getByRole('radio', { name: 'PR merged by me', exact: true }).check()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(links).toHaveText(['Other merge'])
  await expect(rows.locator('strong')).toHaveText(['PR merged'])
  await expect(filters).toContainText('PR merged by me')
  expect(new URL(page.url()).search).toBe('?type=pr_merged_by_me')
  await page.reload()
  await expect(links).toHaveText(['Other merge'])
  await page.goBack()
  await expect(links).toHaveText(['Seed change'])
  await expect(filters).toContainText('PR accepted')
  await page.goForward()
  await expect(links).toHaveText(['Other merge'])
  await expect(filters).toContainText('PR merged by me')
  await page.goBack()
  await expect(links).toHaveText(['Seed change'])

  await page.getByRole('link', { name: 'Português', exact: true }).click()
  await expect(page).toHaveURL(/\/pt\/\?type=pr_accepted$/)
  await expect(links).toHaveText(['Seed change'])
  await expect(rows.locator('strong')).toHaveText(['PR aceito'])
  await expect(rows).toContainText('@maintainer')
  await expect(links).toHaveAttribute('href', accepted.url)
  const ptFilters = page.getByRole('button', { name: 'Filtros', exact: true })
  await expect(ptFilters).toContainText('PR aceito')
  await expect(ptFilters).toHaveAttribute('aria-expanded', 'false')
  await page.getByRole('button', { name: 'Copiar link' }).click()
  await expect(page.getByText('Link copiado')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url())
  await ptFilters.click()
  await page.getByLabel('Tipo de atividade', { exact: true }).click()
  await expect(page.getByRole('radio', { name: 'PR aceito', exact: true })).toBeChecked()
})

test('a specific activity selection combines with period, repository and title when submitted with Enter', async ({ page }) => {
  const matching = acceptedPR(201, '2026-11', { subject: 'Seed change' })
  const otherTitle = acceptedPR(202, '2026-11', { subject: 'Different change' })
  const otherRepo = acceptedPR(203, '2026-11', {
    subject: 'Seed change', repository: { name: 'example/project-extra' }, url: 'https://github.com/example/project-extra/pull/203',
  })
  const otherMonth = acceptedPR(204, '2026-12', { subject: 'Seed change' })
  const otherMerge = opening({
    id: 'own-merge-205', type: 'pr_merged', resource: { number: 205 },
    url: 'https://github.com/example/project/pull/205', subject: 'Seed change',
  })
  await fixtureData(page, undefined, { '2026-12': [otherMonth], '2026-11': [otherMerge, matching, otherTitle, otherRepo] })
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
  await expect(page.getByRole('button', { name: 'Filtros', exact: true })).toContainText('PR aceito · 2026-11 · EXAMPLE/PROJECT')
  await expect(page.getByRole('button', { name: 'Filtros', exact: true })).toHaveAttribute('aria-expanded', 'false')
  expect(new URL(page.url()).search).toBe(query)
  await page.reload()
  await expect(links).toHaveAttribute('href', matching.url)
  expect(new URL(page.url()).search).toBe(query)
})

for (const locale of ['en', 'pt'] as const) {
  test(`empty activity categories remain selectable and invalid subtype links recover in ${locale}`, async ({ page }) => {
    const pt = locale === 'pt'
    const route = pt ? 'pt/' : './'
    const requests = monthlyRequests(page)
    await fixtureData(page)
    await page.goto(route + '?type=review_approved')
    await expect(page.getByText(pt ? 'Nenhuma atividade corresponde aos filtros nos dados publicados.' : 'No matching activity in the published data.')).toBeVisible()
    await expect(page.getByText(pt ? 'Fim dos resultados disponíveis.' : 'End of available results.')).toBeVisible()
    await expect(page.locator('.event-row')).toHaveCount(0)
    expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json', '2026/2026-10.json'])
    await page.getByRole('button', { name: pt ? 'Filtros' : 'Filters', exact: true }).click()
    await page.getByLabel(pt ? 'Tipo de atividade' : 'Activity type', { exact: true }).click()
    const approved = page.getByRole('radio', { name: pt ? 'Revisão aprovada' : 'Review approved', exact: true })
    await expect(approved).toBeChecked()
    await expect(approved).toBeEnabled()

    for (const invalid of ['type=pr_approval', 'type=pr_accepted&type=pr_merged_by_me']) {
      await page.goto(route + '?' + invalid)
      await expect(page.getByText(pt ? 'Seleção inválida. Escolha um período e filtros válidos.' : 'Invalid selection. Choose a valid period and filters.')).toBeVisible()
      await page.getByRole('button', { name: pt ? 'Redefinir seleção' : 'Reset selection' }).click()
      await expect(page.locator('.event-row a')).toHaveText(['December activity', 'Seed acceptance', 'Seed opening'])
      expect(new URL(page.url()).search).toBe('')
    }
  })
}

test('a dense accepted PR selection consumes matching rows in batches before requesting older months', async ({ page }) => {
  const december = Array.from({ length: 31 }, (_, i) => acceptedPR(1001 + i, '2026-12'))
  const november = Array.from({ length: 4 }, (_, i) => acceptedPR(2001 + i, '2026-11'))
  const mixed = december.flatMap((row, i) => [
    row,
    opening({
      id: row.id + '-unmatched', type: i % 2 === 0 ? 'pr_merged' : 'pr_opened',
      timestamp: row.timestamp, localDate: row.localDate, subject: 'Unmatched ' + i,
      resource: { number: 3001 + i }, url: 'https://github.com/example/project/pull/' + (3001 + i),
    }),
  ])
  await fixtureData(page, undefined, { '2026-12': mixed, '2026-11': november })
  const requests = monthlyRequests(page)
  const links = page.locator('.event-row a')

  await page.goto('./?type=pr_accepted')
  await expect(links).toHaveCount(30)
  await expect(links).toHaveText(december.slice(0, 30).map(row => row.subject))
  expect(requests).toEqual(['2026/2026-12.json'])
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await expect(links).toHaveCount(35)
  await expect(page.getByText('End of available results.')).toBeVisible()
  expect(await links.evaluateAll(items => items.map(item => item.getAttribute('href')))).toEqual([...december, ...november].map(row => row.url))
  expect(requests).toEqual(['2026/2026-12.json', '2026/2026-11.json'])
  expect(new URL(page.url()).search).toBe('?type=pr_accepted')
})
