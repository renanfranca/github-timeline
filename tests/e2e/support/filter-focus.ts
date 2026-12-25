import { expect, type Locator, type Page } from '@playwright/test'

export function filterControls(page: Page, pt: boolean) {
  return {
    outer: page.getByRole('button', { name: pt ? 'Filtros' : 'Filters', exact: true }),
    clear: page.getByRole('button', { name: pt ? 'Limpar filtros' : 'Clear filters', exact: true }),
    period: page.getByRole('combobox', { name: pt ? 'Período' : 'Period' }),
    repository: page.getByLabel(pt ? 'Repositório' : 'Repository', { exact: true }),
    picker: page.getByLabel(pt ? 'Tipo de atividade' : 'Activity type', { exact: true }),
    standard: page.getByRole('radio', { name: pt ? 'Minhas contribuições' : 'My contributions', exact: true }),
    all: page.getByRole('radio', { name: pt ? 'Todas as ações' : 'All actions', exact: true }),
    submit: page.getByRole('button', { name: pt ? 'Buscar' : 'Search', exact: true }),
    query: page.getByLabel(pt ? 'Buscar títulos' : 'Search titles'),
    from: page.getByLabel(pt ? 'De' : 'From', { exact: true }),
    to: page.getByLabel(pt ? 'Até' : 'To', { exact: true }),
  }
}

export async function focusGeometry(control: Locator) {
  return control.evaluate(element => {
    const rect = element.getBoundingClientRect()
    const row = element.closest('form')!.querySelector('.search-field')!
    const search = row.getBoundingClientRect()
    const headerBottom = Math.max(0, ...Array.from(document.querySelectorAll('.VPNav, .VPLocalNav'))
      .filter(header => ['fixed', 'sticky'].includes(getComputedStyle(header).position) && header.getBoundingClientRect().width > 0)
      .map(header => header.getBoundingClientRect().bottom))
    const style = getComputedStyle(element)
    const outline = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
    return {
      rect: rect.toJSON(), search: search.toJSON(), headerBottom, outline, outlineStyle: style.outlineStyle,
      focused: element === document.activeElement, keyboard: element.matches(':focus-visible'),
      hit: element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
      topBoundary: row.contains(element) ? headerBottom : Math.max(headerBottom, search.bottom),
      height: innerHeight, width: innerWidth, scroll: scrollY,
    }
  })
}

export async function expectVisibleFilterFocus(control: Locator, description: string) {
  await expect(control).toBeFocused()
  const focus = await focusGeometry(control)
  console.log(`${description}: ${JSON.stringify(focus)}`)
  expect(focus.outlineStyle).not.toBe('none')
  expect(focus.outline).toBeGreaterThan(0)
  expect(focus.rect.top - focus.outline).toBeGreaterThanOrEqual(focus.topBoundary)
  expect(focus.rect.bottom + focus.outline).toBeLessThanOrEqual(focus.height)
  expect(focus.rect.left - focus.outline).toBeGreaterThanOrEqual(0)
  expect(focus.rect.right + focus.outline).toBeLessThanOrEqual(focus.width)
  expect(focus.hit).toBe(true)
  return focus
}

// Use the actual sticky row and control positions rather than a viewport-specific scroll offset.
export async function alignBelowSearch(control: Locator, mobile: boolean) {
  await control.evaluate(element => {
    const row = element.closest('form')!.querySelector('.search-field')!
    scrollBy(0, row.getBoundingClientRect().top - parseFloat(getComputedStyle(row).top) + 20)
    scrollBy(0, element.getBoundingClientRect().top - row.getBoundingClientRect().bottom - 10)
  })
  if (mobile) await expect(control.page().locator('.VPLocalNav')).toBeVisible()
}
