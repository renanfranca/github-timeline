import MarkdownIt from 'markdown-it'

const imageLabels = { en: 'Image', pt: 'Imagem' } as const
export const contentRel = 'nofollow ugc noopener noreferrer'

// Only https URLs with a host and without credentials become links.
export function safeLink(value: string): boolean {
  if (!/^https:\/\/[^/\s?#@\\]+(?:[/?#]|$)/i.test(value)) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname.length > 0 && !url.username && !url.password
  } catch { return false }
}

function create(locale: keyof typeof imageLabels): MarkdownIt {
  const md = new MarkdownIt('default', { html: false, linkify: false, typographer: false, breaks: true })
  md.validateLink = safeLink
  const escape = md.utils.escapeHtml
  md.renderer.rules.link_open = (tokens, index, options, _env, self) => {
    tokens[index].attrSet('rel', contentRel)
    return self.renderToken(tokens, index, options)
  }
  md.renderer.rules.image = (tokens, index, _options, env, self) => {
    const token = tokens[index]
    const alt = self.renderInlineAsText(token.children ?? [], md.options, env).trim()
    const src = token.attrGet('src') ?? ''
    const label = escape(alt || imageLabels[locale])
    return safeLink(src) ? `<a href="${escape(src)}" rel="${contentRel}">${label}</a>` : label
  }
  const fence = md.renderer.rules.fence!
  const codeBlock = md.renderer.rules.code_block!
  md.renderer.rules.fence = (...args) => '<div class="md-scroll">' + fence(...args) + '</div>'
  md.renderer.rules.code_block = (...args) => '<div class="md-scroll">' + codeBlock(...args) + '</div>'
  md.renderer.rules.table_open = () => '<div class="md-scroll"><table>'
  md.renderer.rules.table_close = () => '</table></div>'
  md.renderer.rules.task_checkbox = (tokens, index) =>
    `<input type="checkbox" disabled${tokens[index].meta.checked ? ' checked' : ''}> `
  md.core.ruler.push('task_lists', state => {
    state.tokens.forEach((token, index) => {
      if (token.type !== 'inline' || state.tokens[index - 2]?.type !== 'list_item_open') return
      const first = token.children?.[0]
      const match = first?.type === 'text' ? /^\[([ xX])\]\s+/.exec(first.content) : null
      if (!first || !match) return
      first.content = first.content.slice(match[0].length)
      const box = new state.Token('task_checkbox', '', 0)
      box.meta = { checked: match[1] !== ' ' }
      token.children!.unshift(box)
    })
  })
  return md
}

const renderers = new Map<keyof typeof imageLabels, MarkdownIt>()
export function renderMarkdown(text: string, locale: keyof typeof imageLabels): string {
  let md = renderers.get(locale)
  if (!md) renderers.set(locale, md = create(locale))
  return md.render(text)
}
