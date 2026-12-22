import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite'

export function distributionNotices(): Plugin {
  let server = false
  return {
    name: 'timeline-distribution-notices',
    apply: 'build',
    configResolved(config) { server = Boolean(config.build.ssr) },
    generateBundle(_, bundle) {
      if (server) return
      const packages = new Set<string>()
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue
        for (const filename of Object.keys(output.modules)) {
          const marker = '/node_modules/'
          const offset = filename.lastIndexOf(marker)
          if (offset < 0) continue
          const parts = filename.slice(offset + marker.length).split('/')
          const packageName = parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
          packages.add(filename.slice(0, offset + marker.length) + packageName)
        }
      }
      const notices: string[] = []
      for (const directory of [...packages].sort()) {
        const metadata = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
        const files = readdirSync(directory).filter(name => /^(licen[sc]e|copying|notice)([.-].*)?$/i.test(name))
        if (!files.length && metadata.name.startsWith('@docsearch/') && metadata.version === '3.8.2') {
          notices.push(metadata.name + ' ' + metadata.version, readFileSync('licenses/docsearch-3.8.2.txt', 'utf8'))
          continue
        }
        if (!files.length) throw new Error('Missing distributed license text: ' + metadata.name)
        notices.push(metadata.name + ' ' + metadata.version, ...files.map(file => readFileSync(join(directory, file), 'utf8')))
      }
      this.emitFile({ type: 'asset', fileName: 'THIRD-PARTY-NOTICES.txt', source: notices.join('\n\n') + '\n\nInter font license: Inter-LICENSE.txt\n' })
      this.emitFile({ type: 'asset', fileName: 'LICENSE.txt', source: readFileSync('LICENSE', 'utf8') })
    },
  }
}
