import { renderMarkdown } from '../../src/timeline/markdown'

export function markdownDom(text: string, locale: 'en' | 'pt' = 'en'): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = renderMarkdown(text, locale)
  return root
}
