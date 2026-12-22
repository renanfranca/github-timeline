import type { EventType } from '../../../src/timeline/events'
import type { ActivityFilter } from '../../../src/timeline/filters'

const actionsEn: Record<EventType, string> = {
  pr_opened: 'PR opened', pr_merged: 'PR merged', pr_closed: 'PR closed', pr_reopened: 'PR reopened',
  review: 'Review submitted', review_comment: 'Review comment', issue_opened: 'Issue opened',
  issue_closed: 'Issue closed', issue_reopened: 'Issue reopened', issue_comment: 'Issue comment',
  commit: 'Commit authored', push: 'Push', release: 'Release', ref_created: 'Ref created',
  ref_deleted: 'Ref deleted', fork: 'Fork', star: 'Star',
}
const actionsPt: Record<EventType, string> = {
  pr_opened: 'PR aberto', pr_merged: 'PR mesclado', pr_closed: 'PR fechado', pr_reopened: 'PR reaberto',
  review: 'Revisão enviada', review_comment: 'Comentário de revisão', issue_opened: 'Issue aberta',
  issue_closed: 'Issue fechada', issue_reopened: 'Issue reaberta', issue_comment: 'Comentário na conversa',
  commit: 'Commit criado', push: 'Push', release: 'Release', ref_created: 'Referência criada',
  ref_deleted: 'Referência excluída', fork: 'Fork', star: 'Star',
}
type ActivityLabels = Record<ActivityFilter | '', string>
export const activityGroups = [
  [
    { id: 'overview', values: ['', 'all'] },
    { id: 'pullRequests', values: ['pr_opened', 'pr_merged', 'pr_merged_by_me', 'pr_accepted', 'pr_closed', 'pr_reopened'] },
    { id: 'reviews', values: ['review', 'review_comment', 'review_approved', 'review_changes_requested', 'review_commented', 'review_dismissed'] },
  ],
  [
    { id: 'issues', values: ['issue_opened', 'issue_closed', 'issue_reopened', 'issue_comment'] },
    { id: 'commits', values: ['commit', 'push', 'release'] },
    { id: 'refs', values: ['ref_created', 'ref_deleted', 'repository_created', 'repository_deleted', 'branch_created', 'branch_deleted', 'tag_created', 'tag_deleted'] },
    { id: 'social', values: ['star', 'fork'] },
  ],
] as const satisfies readonly (readonly { id: string; values: readonly (ActivityFilter | '')[] }[])[]

type GroupLabels = Record<typeof activityGroups[number][number]['id'], string>
const groupsEn: GroupLabels = {
  overview: 'Overview', pullRequests: 'Pull requests', reviews: 'Code reviews',
  issues: 'Issues and conversations', commits: 'Commits, pushes and releases',
  refs: 'Repositories, branches and tags', social: 'Stars and forks',
}
const groupsPt: GroupLabels = {
  overview: 'Visão geral', pullRequests: 'Pull requests', reviews: 'Revisões de código',
  issues: 'Issues e conversas', commits: 'Commits, pushes e releases',
  refs: 'Repositórios, branches e tags', social: 'Stars e forks',
}
const activityEn: ActivityLabels = {
  ...actionsEn,
  '': 'My contributions', all: 'All actions',
  pr_merged: 'All merged PRs', pr_merged_by_me: 'PR merged by me', pr_accepted: 'PR accepted',
  review: 'All submitted reviews', review_approved: 'Review approved', review_changes_requested: 'Changes requested',
  review_commented: 'Review commented', review_dismissed: 'Review dismissed',
  issue_comment: 'Conversation comment',
  ref_created: 'All refs created', ref_deleted: 'All refs deleted',
  repository_created: 'Repository created', repository_deleted: 'Repository deleted',
  branch_created: 'Branch created', branch_deleted: 'Branch deleted',
  tag_created: 'Tag created', tag_deleted: 'Tag deleted',
}
const activityPt: ActivityLabels = {
  ...actionsPt,
  '': 'Minhas contribuições', all: 'Todas as ações',
  pr_merged: 'Todos os PRs mesclados', pr_merged_by_me: 'PR mesclado por mim', pr_accepted: 'PR aceito',
  review: 'Todas as revisões enviadas', review_approved: 'Revisão aprovada', review_changes_requested: 'Alterações solicitadas',
  review_commented: 'Revisão comentada', review_dismissed: 'Revisão dispensada',
  ref_created: 'Referências criadas (todas)', ref_deleted: 'Referências excluídas (todas)',
  repository_created: 'Repositório criado', repository_deleted: 'Repositório excluído',
  branch_created: 'Branch criada', branch_deleted: 'Branch excluída',
  tag_created: 'Tag criada', tag_deleted: 'Tag excluída',
}
export const messages = {
  en: {
    actions: actionsEn, activity: activityEn, groups: groupsEn, accepted: activityEn.pr_accepted, language: 'Português', date: 'Day', month: 'Month', year: 'Year', interval: 'Interval',
    period: 'Period', from: 'From', to: 'To', filters: 'Filters', search: 'Search', entireHistory: 'Entire published history',
    type: 'Activity type', repo: 'Repository', query: 'Search titles',
    clear: 'Clear filters', copy: 'Copy link', copied: 'Link copied', copyFailed: 'Copy this link from the address bar.',
    loading: 'Loading activity…', error: 'Could not load all requested data.', retry: 'Retry', invalid: 'Invalid selection. Choose a valid period and filters.',
    reset: 'Reset selection', more: 'Load more', end: 'End of available results.', additional: 'More results may be available.', noMatches: 'No matching activity in the published data.',
    noEvents: 'No events recorded in consulted data.', unimported: 'Unimported', partial: 'Partial coverage', consulted: 'Source consulted',
    deferred: 'Acquisition deferred', coverage: 'Source coverage', updated: 'Dataset updated', never: 'No successful update yet',
    zone: 'Time zone: America/Sao_Paulo', progress: 'Months loaded', stale: 'Recent synchronization may be delayed', incomplete: 'Source coverage is incomplete.',
    hiddenEarlier: 'Earlier dates are hidden by the timeline settings.',
    notYetEligible: 'Dates after the latest eligible day await the next collection.',
    awaitingCollection: 'The published window currently extends through',
    recentThrough: 'Recent consultation through', noRecent: 'No completed daily consultation yet.',
    noCoverage: 'No source coverage has been recorded.', reasons: 'Known limitations',
    unsupported: 'This page does not support the published data version. Reload the page later.',
    details: 'Details', detailsLoading: 'Loading details…', detailsError: 'Could not load the details.',
    detailKinds: { pr: 'PR description', issue: 'Issue description', issue_comment: 'Comment', review_comment: 'Review comment', review: 'Review', commit: 'Commit message', release: 'Release notes' },
    captured: 'Captured on', viewOriginal: 'View on GitHub', continueReading: 'Continue reading on GitHub',
    repositoryInfo: 'open repository information', repositoryLoading: 'Loading repository information…',
    repositoryError: 'Could not load repository information.', noDescription: 'No description',
    repositoryUnavailable: 'Repository information unavailable', repositoryFrom: 'Repository information from',
    primaryLanguage: 'Language', topics: 'Topics', stars: 'Stars', openRepository: 'Open on GitHub', onlyRepository: 'Show only this repository',
  },
  pt: {
    actions: actionsPt, activity: activityPt, groups: groupsPt, accepted: activityPt.pr_accepted, language: 'English', date: 'Dia', month: 'Mês', year: 'Ano', interval: 'Intervalo',
    period: 'Período', from: 'De', to: 'Até', filters: 'Filtros', search: 'Buscar', entireHistory: 'Todo o histórico publicado',
    type: 'Tipo de atividade', repo: 'Repositório', query: 'Buscar títulos',
    clear: 'Limpar filtros', copy: 'Copiar link', copied: 'Link copiado', copyFailed: 'Copie o link da barra de endereços.',
    loading: 'Carregando atividades…', error: 'Não foi possível carregar todos os dados solicitados.', retry: 'Tentar novamente', invalid: 'Seleção inválida. Escolha um período e filtros válidos.',
    reset: 'Redefinir seleção', more: 'Carregar mais', end: 'Fim dos resultados disponíveis.', additional: 'Pode haver mais resultados.', noMatches: 'Nenhuma atividade corresponde aos filtros nos dados publicados.',
    noEvents: 'Nenhum evento registrado nos dados consultados.', unimported: 'Não importado', partial: 'Cobertura parcial', consulted: 'Fonte consultada',
    deferred: 'Coleta adiada', coverage: 'Cobertura das fontes', updated: 'Dados atualizados', never: 'Nenhuma atualização bem-sucedida',
    zone: 'Fuso horário: America/Sao_Paulo', progress: 'Meses carregados', stale: 'A sincronização recente pode estar atrasada', incomplete: 'A cobertura das fontes está incompleta.',
    hiddenEarlier: 'Datas anteriores estão ocultas pelas configurações da linha do tempo.',
    notYetEligible: 'Datas após o último dia elegível aguardam a próxima coleta.',
    awaitingCollection: 'A janela publicada abrange os dias até',
    recentThrough: 'Consulta recente até', noRecent: 'Ainda não há consulta diária concluída.',
    noCoverage: 'Nenhuma cobertura de fonte registrada.', reasons: 'Limitações conhecidas',
    unsupported: 'Esta página não suporta a versão dos dados publicados. Recarregue a página mais tarde.',
    details: 'Detalhes', detailsLoading: 'Carregando detalhes…', detailsError: 'Não foi possível carregar os detalhes.',
    detailKinds: { pr: 'Descrição do PR', issue: 'Descrição da issue', issue_comment: 'Comentário', review_comment: 'Comentário de revisão', review: 'Revisão', commit: 'Mensagem do commit', release: 'Notas da release' },
    captured: 'Capturado em', viewOriginal: 'Ver no GitHub', continueReading: 'Continuar lendo no GitHub',
    repositoryInfo: 'abrir informações do repositório', repositoryLoading: 'Carregando informações do repositório…',
    repositoryError: 'Não foi possível carregar as informações do repositório.', noDescription: 'Sem descrição',
    repositoryUnavailable: 'Informações do repositório indisponíveis', repositoryFrom: 'Informações do repositório de',
    primaryLanguage: 'Linguagem', topics: 'Tópicos', stars: 'Estrelas', openRepository: 'Abrir no GitHub', onlyRepository: 'Ver só este repositório',
  },
}
export type Locale = keyof typeof messages

const reasons: Record<string, [string, string]> = {
  'events-retention-limit': ['Events covers at most 30 days.', 'Events cobre até 30 dias.'],
  'events-capacity-limit': ['Events reached its 300-record limit.', 'Events atingiu o limite de 300 registros.'],
  'events-missed-window': ['Some dates are outside the available Events window.', 'Algumas datas estão fora da janela disponível do Events.'],
  'events-poll-deferred': ['Events polling is deferred until the next permitted request.', 'A consulta ao Events foi adiada até a próxima requisição permitida.'],
  'events-failed': ['Events acquisition failed.', 'A coleta do Events falhou.'],
  'search-index-and-default-branch-limits': ['Search is limited to indexed public resources and default-branch commits.', 'Search se limita aos recursos públicos indexados e commits da branch padrão.'],
  'search-incomplete': ['Search results were incomplete.', 'Os resultados de Search estavam incompletos.'],
  'search-failed': ['Search acquisition failed.', 'A coleta de Search falhou.'],
  'unsupported-event': ['Some event families are unsupported.', 'Algumas famílias de eventos ainda não são suportadas.'],
  'unsupported-action': ['Some source actions are unsupported.', 'Algumas ações da fonte ainda não são suportadas.'],
  'unverified-resource': ['Some resources could not be verified as eligible and public.', 'Não foi possível verificar a elegibilidade e visibilidade pública de alguns recursos.'],
  'push-compare-unavailable': ['The push has no available comparable range.', 'O push não tem um intervalo disponível para comparação.'],
  'push-compare-diverged': ['The compared refs have diverged or do not establish a complete push range.', 'As referências comparadas divergem ou não comprovam todo o intervalo do push.'],
  'push-compare-unattributed': ['Some compared commits have no verified author identity.', 'Alguns commits comparados não têm identidade de autoria verificada.'],
  'push-compare-capacity-limit': ['The commit comparison reached its bounded page limit.', 'A comparação de commits atingiu o limite de páginas.'],
  'unverified-commit-comparison': ['The commit comparison was incomplete and will need a retry.', 'A comparação de commits ficou incompleta e precisa ser repetida.'],
  'unverified-commit': ['Some commits could not be verified.', 'Não foi possível verificar alguns commits.'],
  'unverified-pr-transition': ['Some PR transitions could not be verified.', 'Não foi possível verificar algumas transições de PR.'],
  'archive-declared-full': ['The import was declared a complete query export.', 'A importação foi declarada uma exportação completa da consulta.'],
  'archive-declared-incomplete': ['The declared complete import could not be fully verified.', 'Não foi possível verificar toda a importação declarada completa.'],
  'archive-sample-only': ['The archive import covers a partial sample.', 'A importação do arquivo cobre uma amostra parcial.'],
  'archive-invalid-record': ['Some archive lines were malformed.', 'Algumas linhas do arquivo estavam malformadas.'],
  'archive-invalid-or-failed-record': ['Some archive records were invalid or failed verification.', 'Alguns registros do arquivo eram inválidos ou falharam na verificação.'],
  'identity-or-acquisition-failed': ['Account identity or acquisition could not be verified.', 'Não foi possível verificar a identidade da conta ou concluir a coleta.'],
  'partial-day': ['Only part of the calendar day was consulted.', 'Apenas parte do dia foi consultada.'],
  'identity-conflict': ['Some source identities could not be reconciled.', 'Não foi possível reconciliar algumas identidades da fonte.'],
  'Unresolved event identity conflict': ['Some event identities could not be reconciled.', 'Não foi possível reconciliar algumas identidades de eventos.'],
}
export function coverageReason(reason: string, locale: Locale): string {
  return reasons[reason]?.[locale === 'pt' ? 1 : 0] ?? (locale === 'pt' ? 'Limitação adicional registrada.' : 'Additional recorded limitation.')
}
export function sourceLabel(source: string): string {
  return ({
    'rest-events': 'REST Events', 'rest-search': 'REST Search', gharchive: 'GH Archive',
  } as Record<string, string>)[source] ?? source
}

export function civilDate(timestamp: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === 'pt' ? 'pt-BR' : 'en', { dateStyle: 'medium', timeZone: 'America/Sao_Paulo' }).format(new Date(timestamp))
}
export function formatCount(value: number, locale: Locale): string {
  return new Intl.NumberFormat(locale === 'pt' ? 'pt-BR' : 'en').format(value)
}
