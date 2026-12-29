import { expect, type Page } from '@playwright/test'
import { opening } from '../../fixtures/activity'
import type { TimelineEvent } from '../../../src/timeline/events'

export function acceptedPR(
  number: number,
  month: string,
  overrides: Partial<Pick<TimelineEvent, 'subject' | 'repository' | 'url'>> = {},
) {
  return opening({
    id: 'accepted-' + number,
    type: 'pr_merged',
    relationship: 'accepted_pr',
    actor: { id: 9, login: 'maintainer' },
    author: { id: 6011616, login: 'renanfranca' },
    timestamp: month + '-15T12:00:00Z',
    localDate: month + '-15',
    resource: { number },
    sourceRefs: [{ source: 'rest-search', id: 'pr:' + number + ':merged' }],
    url: 'https://github.com/example/project/pull/' + number,
    subject: 'Accepted PR ' + number,
    ...overrides,
  })
}

const groups = [
  {
    names: ['Overview', 'Visão geral'],
    options: [
      ['', 'My contributions', 'Minhas contribuições'],
      ['all', 'All actions', 'Todas as ações'],
    ],
  },
  {
    names: ['Pull requests', 'Pull requests'],
    options: [
      ['pr_opened', 'PR opened', 'PR aberto'],
      ['pr_merged', 'All merged PRs', 'Todos os PRs mesclados'],
      ['pr_merged_by_me', 'PR merged by me', 'PR mesclado por mim'],
      ['pr_accepted', 'PR accepted', 'PR aceito'],
      ['pr_closed', 'PR closed', 'PR fechado'],
      ['pr_reopened', 'PR reopened', 'PR reaberto'],
    ],
  },
  {
    names: ['Code reviews', 'Revisões de código'],
    options: [
      ['review', 'All submitted reviews', 'Todas as revisões enviadas'],
      ['review_comment', 'Review comment', 'Comentário de revisão'],
      ['review_approved', 'Review approved', 'Revisão aprovada'],
      ['review_changes_requested', 'Changes requested', 'Alterações solicitadas'],
      ['review_commented', 'Review commented', 'Revisão comentada'],
      ['review_dismissed', 'Review dismissed', 'Revisão dispensada'],
    ],
  },
  {
    names: ['Issues and conversations', 'Issues e conversas'],
    options: [
      ['issue_opened', 'Issue opened', 'Issue aberta'],
      ['issue_closed', 'Issue closed', 'Issue fechada'],
      ['issue_reopened', 'Issue reopened', 'Issue reaberta'],
      ['issue_comment', 'Conversation comment', 'Comentário na conversa'],
    ],
  },
  {
    names: ['Commits, pushes and releases', 'Commits, pushes e releases'],
    options: [
      ['commit', 'Commit authored', 'Commit criado'],
      ['push', 'Push', 'Push'],
      ['release', 'Release', 'Release'],
    ],
  },
  {
    names: ['Repositories, branches and tags', 'Repositórios, branches e tags'],
    options: [
      ['ref_created', 'All refs created', 'Referências criadas (todas)'],
      ['ref_deleted', 'All refs deleted', 'Referências excluídas (todas)'],
      ['repository_created', 'Repository created', 'Repositório criado'],
      ['repository_deleted', 'Repository deleted', 'Repositório excluído'],
      ['branch_created', 'Branch created', 'Branch criada'],
      ['branch_deleted', 'Branch deleted', 'Branch excluída'],
      ['tag_created', 'Tag created', 'Tag criada'],
      ['tag_deleted', 'Tag deleted', 'Tag excluída'],
    ],
  },
  {
    names: ['Stars and forks', 'Stars e forks'],
    options: [
      ['star', 'Star', 'Star'],
      ['fork', 'Fork', 'Fork'],
    ],
  },
] as const

const COLUMNS = { en: 1, pt: 2 } as const

export function groupsIn(locale: 'en' | 'pt') {
  const column = COLUMNS[locale]
  return groups.map(({ names, options }) => ({
    name: names[column - 1],
    options: options.map((option) => [option[0], option[column]]),
  }))
}

// Every group of the picker, in order, with the values and the labels of its options.
export async function expectActivityGroups(page: Page, locale: 'en' | 'pt') {
  for (const { name, options } of groupsIn(locale)) {
    const group = page.getByRole('group', { name, exact: true })
    await expect(group).toBeVisible()
    const shown = await group.getByRole('radio').evaluateAll((inputs) =>
      inputs.map((input) => {
        const radio = input as HTMLInputElement
        return [radio.value, radio.labels?.[0]?.textContent?.trim()]
      }),
    )
    expect(shown, name).toEqual(options)
  }
}
