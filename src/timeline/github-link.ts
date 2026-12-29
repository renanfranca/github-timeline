// An origin holds the protocol, the host and any port that is not the default one.
function isPlainGithubUrl(url: URL): boolean {
  return (
    url.origin === 'https://github.com' && url.username + url.password + url.search === ''
  )
}

export function isPublicLinkOf(url: URL, repositoryNames: string[]): boolean {
  const path = url.pathname.toLowerCase()
  const prefixes = repositoryNames.map((name) => '/' + name.toLowerCase())
  return (
    isPlainGithubUrl(url) &&
    prefixes.some((prefix) => path === prefix || path.startsWith(prefix + '/'))
  )
}
