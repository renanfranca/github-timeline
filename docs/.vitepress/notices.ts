import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import type { Plugin } from 'vite'

type PackageMetadata = { name: string; version: string }
type BundleOutput = { type: string; modules?: Record<string, unknown> }

function packageDirFromModule(filename: string): string | undefined {
  const marker = '/node_modules/'
  const offset = filename.lastIndexOf(marker)
  if (offset < 0) return undefined
  const parts = filename.slice(offset + marker.length).split('/')
  const packageName = parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
  return filename.slice(0, offset + marker.length) + packageName
}

function distributedPackageDirectories(bundle: Record<string, BundleOutput>): string[] {
  const packages = new Set<string>()
  for (const output of Object.values(bundle)) {
    if (output.type !== 'chunk' || !output.modules) continue
    for (const filename of Object.keys(output.modules)) {
      const directory = packageDirFromModule(filename)
      if (directory) packages.add(directory)
    }
  }
  return [...packages].sort()
}

function readPackageMetadata(directory: string): PackageMetadata {
  const raw: unknown = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
  if (
    raw === null ||
    typeof raw !== 'object' ||
    !('name' in raw) ||
    !('version' in raw) ||
    typeof raw.name !== 'string' ||
    typeof raw.version !== 'string'
  ) {
    throw new Error('Invalid package metadata: ' + directory)
  }
  return { name: raw.name, version: raw.version }
}

function packageNoticeEntries(directory: string): string[] {
  const metadata = readPackageMetadata(directory)
  const files = readdirSync(directory).filter((name) =>
    /^(licen[sc]e|copying|notice)([.-].*)?$/i.test(name),
  )
  if (
    !files.length &&
    metadata.name.startsWith('@docsearch/') &&
    metadata.version === '3.8.2'
  ) {
    return [
      metadata.name + ' ' + metadata.version,
      readFileSync('licenses/docsearch-3.8.2.txt', 'utf8'),
    ]
  }
  if (!files.length) throw new Error('Missing distributed license text: ' + metadata.name)
  return [
    metadata.name + ' ' + metadata.version,
    ...files.map((file) => readFileSync(join(directory, file), 'utf8')),
  ]
}

export function distributionNotices(): Plugin {
  let server = false
  return {
    name: 'timeline-distribution-notices',
    apply: 'build',
    configResolved(config): void {
      server = Boolean(config.build.ssr)
    },
    generateBundle(_, bundle): void {
      if (server) return
      const notices = distributedPackageDirectories(bundle).flatMap(packageNoticeEntries)
      this.emitFile({
        type: 'asset',
        fileName: 'THIRD-PARTY-NOTICES.txt',
        source: notices.join('\n\n') + '\n\nInter font license: Inter-LICENSE.txt\n',
      })
      this.emitFile({
        type: 'asset',
        fileName: 'LICENSE.txt',
        source: readFileSync('LICENSE', 'utf8'),
      })
    },
  }
}
