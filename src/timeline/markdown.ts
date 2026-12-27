import MarkdownIt from 'markdown-it'

const imageLabels = { en: 'Image', pt: 'Imagem' } as const
export const contentRel = 'nofollow ugc noopener noreferrer'

// Only https URLs with a host and without credentials become links.
export function safeLink(value: string): boolean {
  if (!/^https:\/\/[^/\s?#@\\]+(?:[/?#]|$)/i.test(value)) return false
  try {
    new URL(value)
    return true
  } catch {
    return false
  }
}

function configureLinkAndImageRules(
  md: MarkdownIt,
  locale: keyof typeof imageLabels,
): void {
  const escape = md.utils.escapeHtml
  md.renderer.rules.link_open = (tokens, index, options, _env, self): string => {
    tokens[index].attrSet('rel', contentRel)
    return self.renderToken(tokens, index, options)
  }
  md.renderer.rules.image = (tokens, index, _options, env, self): string => {
    const token = tokens[index]
    const alt = self.renderInlineAsText(token.children!, md.options, env).trim()
    const src = token.attrGet('src')!
    const label = escape(alt || imageLabels[locale])
    return safeLink(src)
      ? `<a href="${escape(src)}" rel="${contentRel}">${label}</a>`
      : label
  }
}

function configureBlockRules(md: MarkdownIt): void {
  const fence = md.renderer.rules.fence!
  const codeBlock = md.renderer.rules.code_block!
  md.renderer.rules.fence = (...args): string =>
    '<div class="md-scroll">' + fence(...args) + '</div>'
  md.renderer.rules.code_block = (...args): string =>
    '<div class="md-scroll">' + codeBlock(...args) + '</div>'
  md.renderer.rules.table_open = (): string => '<div class="md-scroll"><table>'
  md.renderer.rules.table_close = (): string => '</table></div>'
}

function configureTaskLists(md: MarkdownIt): void {
  md.renderer.rules.list_item_open = (tokens, index, options, _env, self): string => {
    const open = self.renderToken(tokens, index, options)
    const inline = tokens[index + 2]
    if (inline.type !== 'inline') return open
    const first = inline.children![0]
    const match = first.type === 'text' ? /^\[([ xX])\]\s+/.exec(first.content) : null
    if (!match) return open
    first.content = first.content.slice(match[0].length)
    return `${open}<input type="checkbox" disabled${match[1] !== ' ' ? ' checked' : ''}> `
  }
}

function create(locale: keyof typeof imageLabels): MarkdownIt {
  const md = new MarkdownIt('default', {
    html: false,
    linkify: false,
    typographer: false,
    breaks: true,
  })
  md.validateLink = safeLink
  configureLinkAndImageRules(md, locale)
  configureBlockRules(md)
  configureTaskLists(md)
  return md
}

const renderers: Record<keyof typeof imageLabels, MarkdownIt> = {
  en: create('en'),
  pt: create('pt'),
}

export function renderMarkdown(text: string, locale: keyof typeof imageLabels): string {
  return renderers[locale].render(text)
}
