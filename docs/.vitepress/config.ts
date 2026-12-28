import { defineConfig } from 'vitepress'

import { distributionNotices } from './notices'

const profile = 'https://github.com/renanfranca'
const repository = profile + '/github-timeline'

export default defineConfig({
  base: '/github-timeline/',
  vite: { plugins: [distributionNotices()] },
  title: 'GitHub Timeline',
  description: 'A personal, chronological timeline of my public GitHub activity.',
  locales: {
    root: {
      label: 'English',
      lang: 'en',
      themeConfig: {
        nav: [
          { text: 'GitHub', link: profile },
          { text: 'Project', link: repository },
        ],
      },
    },
    pt: {
      label: 'Português',
      lang: 'pt-BR',
      title: 'Atividade no GitHub',
      description: 'Uma linha do tempo da minha atividade pública no GitHub.',
      themeConfig: {
        nav: [
          { text: 'GitHub', link: profile },
          { text: 'Projeto', link: repository },
        ],
        langMenuLabel: 'Alterar idioma',
        returnToTopLabel: 'Voltar ao topo',
        darkModeSwitchLabel: 'Aparência',
        sidebarMenuLabel: 'Menu',
      },
    },
  },
  themeConfig: { socialLinks: [{ icon: 'github', link: repository }] },
})
