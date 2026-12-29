export const renan = { id: 6011616, login: 'renanfranca' }
export const profile = { ...renan, created_at: '2013-11-22T16:03:44Z' }
export const maintainer = { id: 99, login: 'maintainer' }
export const repo = {
  id: 42,
  full_name: 'example/project',
  private: false,
  visibility: 'public',
  html_url: 'https://github.com/example/project',
}
export const pr = {
  number: 7,
  user: renan,
  title: 'Seed improvement',
  created_at: '2026-11-30T12:09:08Z',
  merged_at: '2026-11-30T12:28:52Z',
  merged_by: maintainer,
  html_url: 'https://github.com/example/project/pull/7',
}
export const openedIssue = (issue: Record<string, unknown>) => ({
  id: '990',
  type: 'IssuesEvent',
  actor: renan,
  repo: { id: 42, name: 'example/project' },
  created_at: '2026-12-19T12:00:00Z',
  payload: { action: 'opened', issue },
})
export const json = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })
