import { GitHubError } from './github-response'

export const apiOrigin = 'https://api.github.com'

const publicFeedPaths = [
  '/users/renanfranca/events/public',
  '/user/6011616/events/public',
]

export function isPublicFeed(url: URL): boolean {
  return url.pathname.endsWith('/events/public')
}

export function isApiUrl(url: URL): boolean {
  return url.origin === apiOrigin && !url.username && !url.password
}

function samePublicScope(previous: URL, next: URL): boolean {
  if (previous.pathname.startsWith('/search/')) {
    return (
      next.pathname === previous.pathname &&
      next.searchParams.get('q') === previous.searchParams.get('q')
    )
  }
  return !isPublicFeed(previous) || publicFeedPaths.includes(next.pathname)
}

export function redirectTarget(url: URL, response: Response): URL {
  const location = response.headers.get('location')
  if (!location) throw new GitHubError(response.status)
  const redirected = new URL(location, url)
  if (!samePublicScope(url, redirected)) throw new Error('Invalid public-source redirect')
  return redirected
}

export function nextPage(headers: Headers, current: string): string | undefined {
  const matches = headers.get('link')?.match(/<([^>]+)>;\s*rel="next"/)
  if (!matches) return undefined
  const url = new URL(matches[1])
  if (!isApiUrl(url) || !samePublicScope(new URL(current, apiOrigin), url)) {
    throw new Error('Invalid pagination URL')
  }
  return url.href
}
