import { expect, type Locator, type Page } from '@playwright/test'

import type { Screen } from './screens'
import type { SiteText } from './site-text'

export function filterControls(page: Page, text: SiteText) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const radio = (name: string) => page.getByRole('radio', { name, exact: true })
  const field = (name: string) => page.getByLabel(name, { exact: true })

  return {
    outer: button(text.filters),
    clear: button(text.clearFilters),
    submit: button(text.search),
    period: page.getByLabel(text.period),
    month: field(text.month),
    from: field(text.from),
    to: field(text.to),
    repository: field(text.repository),
    picker: field(text.activityType),
    query: page.getByLabel(text.searchTitles),
    radio,
    radios: page.getByRole('radio'),
    checked: page.getByRole('radio', { checked: true }),
    standard: radio(text.myContributions),
    all: radio(text.allActions),
    accepted: radio(text.accepted),
  }
}

export type FilterControls = ReturnType<typeof filterControls>

export async function focusGeometry(control: Locator) {
  return control.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const row = element.closest('form')!.querySelector('.search-field')!
    const search = row.getBoundingClientRect()
    const headerBottom = Math.max(
      0,
      ...Array.from(document.querySelectorAll('.VPNav, .VPLocalNav'))
        .filter(
          (header) =>
            ['fixed', 'sticky'].includes(getComputedStyle(header).position) &&
            header.getBoundingClientRect().width > 0,
        )
        .map((header) => header.getBoundingClientRect().bottom),
    )
    const style = getComputedStyle(element)
    const outline = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
    return {
      rect: rect.toJSON(),
      search: search.toJSON(),
      headerBottom,
      outline,
      outlineStyle: style.outlineStyle,
      focused: element === document.activeElement,
      keyboard: element.matches(':focus-visible'),
      hit: element.contains(
        document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
      ),
      topBoundary: row.contains(element)
        ? headerBottom
        : Math.max(headerBottom, search.bottom),
      height: innerHeight,
      width: innerWidth,
      scroll: scrollY,
    }
  })
}

export async function expectVisibleFilterFocus(control: Locator, description: string) {
  await expect(control, description).toBeFocused()
  const focus = await focusGeometry(control)
  console.log(`${description}: ${JSON.stringify(focus)}`)
  expect(focus.outlineStyle, description).not.toBe('none')
  expect(focus.outline, description).toBeGreaterThan(0)
  expect(focus.rect.top - focus.outline, description).toBeGreaterThanOrEqual(
    focus.topBoundary,
  )
  expect(focus.rect.bottom + focus.outline, description).toBeLessThanOrEqual(focus.height)
  expect(focus.rect.left - focus.outline, description).toBeGreaterThanOrEqual(0)
  expect(focus.rect.right + focus.outline, description).toBeLessThanOrEqual(focus.width)
  expect(focus.hit, description).toBe(true)
  return focus
}

// Use the actual sticky row and control positions rather than a viewport-specific scroll offset.
export async function alignBelowSearch(control: Locator, mobile: boolean) {
  await control.evaluate((element) => {
    const row = element.closest('form')!.querySelector('.search-field')!
    scrollBy(
      0,
      row.getBoundingClientRect().top - parseFloat(getComputedStyle(row).top) + 20,
    )
    scrollBy(
      0,
      element.getBoundingClientRect().top - row.getBoundingClientRect().bottom - 10,
    )
  })
  if (mobile) await expect(control.page().locator('.VPLocalNav')).toBeVisible()
}

// A phone is short enough for the search row to cover the stop that Shift+Tab goes to next.
export async function coverNextStop(control: Locator, covered: Locator, screen: Screen) {
  if (!screen.mobile) return
  await alignBelowSearch(control, true)
  const hidden = await focusGeometry(covered)
  expect(hidden.hit).toBe(false)
  expect(hidden.rect.top).toBeLessThan(hidden.search.bottom)
}

type Stop = keyof Pick<
  FilterControls,
  | 'outer'
  | 'clear'
  | 'submit'
  | 'period'
  | 'repository'
  | 'picker'
  | 'query'
  | 'standard'
  | 'to'
>

export async function expectReverseStops(controls: FilterControls, stops: Stop[]) {
  for (const stop of stops) {
    await controls.outer.page().keyboard.press('Shift+Tab')
    await expectVisibleFilterFocus(controls[stop], `reverse ${stop}`)
  }
}

type Focus = Awaited<ReturnType<typeof focusGeometry>>

const wasInView = ({ hit, rect, topBoundary, height }: Focus, outline: number) =>
  hit && rect.top - outline >= topBoundary && rect.bottom + outline <= height

// A control that was already in view takes the focus without scrolling the page.
export async function expectForwardStops(controls: FilterControls, stops: Stop[]) {
  for (const stop of stops) {
    const previous = await focusGeometry(controls[stop])
    await controls.outer.page().keyboard.press('Tab')
    const focused = await expectVisibleFilterFocus(controls[stop], `forward ${stop}`)
    if (wasInView(previous, focused.outline)) {
      expect(focused.scroll, `forward ${stop}`).toBe(previous.scroll)
    }
  }
}

// Chromium's native date control tabs through its individual date segments.
export async function expectReverseThroughDates({ from, to }: FilterControls) {
  for (let segment = 0; segment < 4; segment++) {
    await to.page().keyboard.press('Shift+Tab')
    if ((await focusGeometry(from)).focused) break
    await expectVisibleFilterFocus(to, 'interval to segment')
  }
  await expectVisibleFilterFocus(from, 'interval from')
}
