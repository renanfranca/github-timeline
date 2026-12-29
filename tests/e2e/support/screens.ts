import type { Page } from '@playwright/test'

type Point = { x: number; y: number }

// Playwright runs a tagged test only in the project the tag names: see playwright.config.ts.
export const desktop = {
  tag: '@desktop',
  mobile: false,
  size: { width: 1280, height: 720 },
  press: (page: Page, { x, y }: Point) => page.mouse.click(x, y),
}

export type Screen = typeof desktop

export const phone = (width: number): Screen => ({
  tag: '@mobile',
  mobile: true,
  size: { width, height: 839 },
  press: (page, { x, y }) => page.touchscreen.tap(x, y),
})

export const screens = [desktop, phone(390), phone(412)]
