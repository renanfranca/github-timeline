// @vitest-environment jsdom
import { expect, it } from 'vitest'

import { renderMarkdown, safeLink } from '../../src/timeline/markdown'
import { markdownDom } from '../fixtures/markdown-dom'

it.each([
  'https://example.com',
  'https://example.com/a',
  'https://example.com?q=1',
  'https://example.com#h',
])('accepts the link %s', (link) => {
  expect(safeLink(link)).toBe(true)
})

it.each([
  'xhttps://example.com',
  'https://[bad',
  'https://example.com\\evil',
  'https://user:pass@example.com',
])('refuses the link %s', (link) => {
  expect(safeLink(link)).toBe(false)
})

it.each([
  ['fenced code', '```ts\nconst x = 1\n```', '</pre>\n</div>'],
  ['indented code', '    const indented = 1', '</pre>\n</div>'],
  ['a table', '| a |\n| - |\n| 1 |', '</table></div>'],
])('closes the scrollable container of %s', (_, text, end) => {
  expect(renderMarkdown(text, 'en')).toContain(end)
})

it('wraps indented code in a scrollable container', () => {
  const code = markdownDom('    const indented = 1').querySelector(
    '.md-scroll > pre > code',
  )

  expect(code?.textContent).toContain('const indented = 1')
})

it('makes a checkbox only of a mark at the start of a list item', () => {
  const tasks = markdownDom(
    '- [X] upper\n- [x]   spaced\n- [ ] open\n- `[x] code`\n- > [x] quoted\n- item [x] mid\n\n[x] paragraph',
  )

  const boxes = [...tasks.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
  expect(boxes.map((box) => [box.checked, box.disabled])).toEqual([
    [true, true],
    [true, true],
    [false, true],
  ])
  const text = tasks.textContent
  expect(text).toContain('[x] code')
  expect(text).toContain('[x] quoted')
  expect(text).toContain('item [x] mid')
  expect(text).toContain('[x] paragraph')
})

it('keeps the space between a checkbox and its text', () => {
  const [item] = markdownDom('- [x]   spaced').querySelectorAll('li')

  expect(item.textContent).toBe(' spaced')
  expect(renderMarkdown('- [ ] open', 'en')).toContain(
    '<input type="checkbox" disabled> open',
  )
})

it.each([
  ['en', 'Image'],
  ['pt', 'Imagem'],
] as const)('names an image with a blank description in %s', (locale, name) => {
  const root = markdownDom('![   ](https://example.com/a.png)', locale)

  expect(root.querySelector('a')?.textContent).toBe(name)
})

it('keeps a single line break and plain dashes', () => {
  expect(markdownDom('a\nb').querySelector('br')).not.toBeNull()
  expect(markdownDom('--').querySelector('p')?.textContent).toBe('--')
})
