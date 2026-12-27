// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { renderMarkdown, safeLink } from '../../src/timeline/markdown'

function dom(text: string, locale: 'en' | 'pt' = 'en') {
  const root = document.createElement('div')
  root.innerHTML = renderMarkdown(text, locale)
  return root
}

it('keeps raw HTML, comments and entities as text instead of markup', () => {
  const root = dom(
    [
      '<script>window.hacked = true</script>',
      '',
      '<img src="https://example.com/x.png" onerror="alert(1)">',
      '',
      '<!-- hidden comment -->',
      '',
      '&lt;b&gt;bold&lt;/b&gt; and <b>tag</b>',
    ].join('\n'),
  )

  expect(root.querySelectorAll('script, img, b, iframe, style')).toHaveLength(0)
  expect(
    [...root.querySelectorAll('*')].some((element) =>
      [...element.attributes].some((attribute) => attribute.name.startsWith('on')),
    ),
  ).toBe(false)
  expect(root.textContent).toContain('<script>window.hacked = true</script>')
  expect(root.textContent).toContain('<!-- hidden comment -->')
  expect(root.textContent).toContain('<b>bold</b> and <b>tag</b>')
})

it('turns images into text links and never creates image elements', () => {
  const root = dom(
    '![Diagram](https://example.com/a.png) ![](https://example.com/b.png) ![Bad](javascript:alert(1))',
    'pt',
  )

  expect(root.querySelectorAll('img')).toHaveLength(0)
  const links = [...root.querySelectorAll('a')]
  expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
    ['Diagram', 'https://example.com/a.png'],
    ['Imagem', 'https://example.com/b.png'],
  ])
  expect(root.textContent).toContain('Bad')
  expect(dom('![](https://example.com/b.png)').querySelector('a')?.textContent).toBe(
    'Image',
  )
})

it('links only valid https URLs without credentials, with the user-generated content relationship', () => {
  const root = dom(
    [
      '[safe](https://github.com/example/project)',
      '[script](javascript:alert(1))',
      '[data](data:text/html;base64,PHNjcmlwdD4=)',
      '[plain](http://example.com)',
      '[relative](/repos/x)',
      '[credentials](https://user:pass@example.com)',
      '[nohost](https:///path)',
      'Bare https://example.com/bare #123 and @someone',
    ].join('\n\n'),
  )

  const links = [...root.querySelectorAll('a')]
  expect(
    links.map((link) => [
      link.textContent,
      link.getAttribute('href'),
      link.getAttribute('rel'),
    ]),
  ).toEqual([
    ['safe', 'https://github.com/example/project', 'nofollow ugc noopener noreferrer'],
  ])
  expect(root.textContent).toContain('[script](javascript:alert(1))')
  expect(root.textContent).toContain('[plain](http://example.com)')
  expect(root.textContent).toContain('#123 and @someone')
})

it('wraps tables and fenced code in horizontally scrollable containers', () => {
  const root = dom(
    '| a | b |\n| - | - |\n| 1 | 2 |\n\n```ts\nconst value = "' +
      'x'.repeat(300) +
      '"\n```',
  )

  expect(root.querySelector('.md-scroll > table')).not.toBeNull()
  expect(root.querySelector('.md-scroll > pre > code')?.textContent).toContain(
    'x'.repeat(300),
  )
})

it('renders the supported GitHub-flavored constructs with read-only task checkboxes', () => {
  const root = dom(
    [
      '# Heading',
      '',
      '*emphasis* **strong** ~~gone~~ `code`',
      '',
      '> quote',
      '',
      '1. first',
      '2. second',
      '',
      '- item',
      '- [ ] todo',
      '- [x] done',
      '',
      '---',
      '',
      'line one  ',
      'line two',
    ].join('\n'),
  )

  for (const selector of [
    'h1',
    'em',
    'strong',
    's',
    'code',
    'blockquote',
    'ol > li',
    'ul > li',
    'hr',
    'br',
  ]) {
    expect(root.querySelector(selector), selector).not.toBeNull()
  }
  const boxes = [...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
  expect(boxes.map((box) => [box.checked, box.disabled])).toEqual([
    [false, true],
    [true, true],
  ])
  expect(root.textContent).not.toContain('[x]')
})

it('renders a plain commit message with a blank line as separate paragraphs', () => {
  const root = dom('Fix the feed\n\nExplain why the feed changed.')

  expect(
    [...root.querySelectorAll('p')].map((paragraph) => paragraph.textContent),
  ).toEqual(['Fix the feed', 'Explain why the feed changed.'])
})

it('accepts only anchored valid https URLs without credentials or backslashes', () => {
  for (const allowed of [
    'https://example.com',
    'https://example.com/a',
    'https://example.com?q=1',
    'https://example.com#h',
  ]) {
    expect(safeLink(allowed), allowed).toBe(true)
  }
  for (const rejected of [
    'xhttps://example.com',
    'https://[bad',
    'https://example.com\\evil',
    'https://user:pass@example.com',
  ]) {
    expect(safeLink(rejected), rejected).toBe(false)
  }
})

it('handles indented code, task list variants, whitespace image alt, breaks, and plain dashes', () => {
  const indented = dom('    const indented = 1')
  expect(indented.querySelector('.md-scroll > pre > code')?.textContent).toContain(
    'const indented = 1',
  )
  expect(renderMarkdown('```ts\nconst x = 1\n```', 'en')).toContain('</pre>\n</div>')
  expect(renderMarkdown('    const indented = 1', 'en')).toContain('</pre>\n</div>')
  expect(renderMarkdown('| a |\n| - |\n| 1 |', 'en')).toContain('</table></div>')

  const tasks = dom(
    '- [X] upper\n- [x]   spaced\n- [ ] open\n- `[x] code`\n- > [x] quoted\n- item [x] mid\n\n[x] paragraph',
  )
  const boxes = [...tasks.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
  expect(boxes.map((box) => [box.checked, box.disabled])).toEqual([
    [true, true],
    [true, true],
    [false, true],
  ])
  expect(tasks.querySelectorAll('li')[1]?.textContent).toBe(' spaced')
  expect(renderMarkdown('- [ ] open', 'en')).toContain(
    '<input type="checkbox" disabled> open',
  )
  expect(tasks.textContent).toContain('[x] code')
  expect(tasks.textContent).toContain('[x] quoted')
  expect(tasks.textContent).toContain('item [x] mid')
  expect(tasks.textContent).toContain('[x] paragraph')

  expect(dom('![   ](https://example.com/a.png)').querySelector('a')?.textContent).toBe(
    'Image',
  )
  expect(
    dom('![   ](https://example.com/a.png)', 'pt').querySelector('a')?.textContent,
  ).toBe('Imagem')
  expect(dom('a\nb').querySelector('br')).not.toBeNull()
  expect(dom('--').querySelector('p')?.textContent).toBe('--')
})
