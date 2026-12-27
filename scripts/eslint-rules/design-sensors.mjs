const INWARD =
  'Dependencies point inward. The timeline domain never imports scripts, docs, or tests.'
const OUTSIDE =
  'The timeline domain is pure. Keep I/O and Node APIs in scripts/timeline/adapters or docs/components.'

export const boundaryImports = {
  patterns: [
    { group: ['**/scripts/**', '**/docs/**', '**/tests/**'], message: INWARD },
    {
      group: [
        'node:*',
        'fs',
        'path',
        'readline',
        'http',
        'https',
        'crypto',
        'child_process',
        'os',
        'url',
        'process',
        'buffer',
        'stream',
        'net',
        'tls',
        'dns',
        'worker_threads',
      ],
      message: OUTSIDE,
    },
  ],
}

export const impureGlobals = [
  { name: 'process', message: OUTSIDE },
  {
    name: 'console',
    message:
      'The timeline domain does not print. Return a value and let a caller render it.',
  },
  { name: 'fetch', message: OUTSIDE },
  { name: 'window', message: OUTSIDE },
  { name: 'document', message: OUTSIDE },
  { name: 'localStorage', message: OUTSIDE },
  { name: 'sessionStorage', message: OUTSIDE },
]

export const nondeterminism = [
  {
    selector: "CallExpression[callee.object.name='Math'][callee.property.name='random']",
    message:
      'The timeline domain must be deterministic. Pass randomness in instead of Math.random().',
  },
  {
    selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
    message:
      'The timeline domain must be deterministic. Pass the instant in instead of Date.now().',
  },
  {
    selector: "NewExpression[callee.name='Date'][arguments.length=0]",
    message:
      'The timeline domain must be deterministic. Pass the instant in instead of new Date().',
  },
  {
    selector: 'CallExpression[callee.name=/^set(Timeout|Interval)$/]',
    message:
      'The timeline domain must be deterministic. Schedule timers outside src/timeline.',
  },
  {
    selector: "MemberExpression[object.name='Temporal'][property.name='Now']",
    message:
      'The timeline domain must be deterministic. Pass the instant in instead of Temporal.Now.',
  },
]
