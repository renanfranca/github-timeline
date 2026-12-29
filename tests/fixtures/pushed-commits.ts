import { renan } from './public-activity'

export const sha = (digit: string) => digit.repeat(40)

export const pushEvent = (payload: Record<string, unknown>, id = '500') => ({
  id,
  type: 'PushEvent',
  actor: renan,
  repo: { id: 42, name: 'example/project' },
  created_at: '2026-12-20T10:00:00Z',
  payload: { ref: 'refs/heads/main', ...payload },
})

export const commitRecord = (hash: string, message = 'Commit ' + hash.slice(0, 6)) => ({
  sha: hash,
  author: renan,
  html_url: 'https://github.com/example/project/commit/' + hash,
  commit: { author: { date: '2026-12-20T09:00:00Z' }, message },
})
