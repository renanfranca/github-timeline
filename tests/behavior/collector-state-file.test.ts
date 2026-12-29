import { linkSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import {
  readCollectorState,
  saveCollectorState,
} from '../../scripts/timeline/collector-state'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-collector-state-')
const state = { poll: { nextPollAt: 1 }, retryAt: 2, publicRetryAt: 3 }

it('reads what it saved, in a new or an existing folder', () => {
  const file = join(temporaryRoot(), 'new', 'folder', 'state.json')

  saveCollectorState(file, { retryAt: 1 })
  saveCollectorState(file, state)

  expect(readCollectorState(file)).toEqual(state)
})

it('saves a readable file that only its owner can open', () => {
  const root = temporaryRoot()
  const file = join(root, 'state.json')

  saveCollectorState(file, { retryAt: 2 })

  expect(readFileSync(file, 'utf8')).toBe('{\n  "retryAt": 2\n}\n')
  expect(statSync(file).mode & 0o777).toBe(0o600)
  expect(readdirSync(root)).toEqual(['state.json'])
})

it('replaces the file at once instead of writing over it', () => {
  const root = temporaryRoot()
  const file = join(root, 'state.json')
  const reader = join(root, 'opened.json')
  saveCollectorState(file, { retryAt: 1 })
  linkSync(file, reader)

  saveCollectorState(file, { retryAt: 2 })

  expect(readCollectorState(reader)).toEqual({ retryAt: 1 })
})

it('starts without any state when there is no file', () => {
  expect(readCollectorState(join(temporaryRoot(), 'state.json'))).toEqual({})
})

it.each(['{', '{"retryAt":-1}', '{"other":1}'])(
  'starts again from the broken or unknown state %s',
  (content) => {
    const file = join(temporaryRoot(), 'state.json')
    writeFileSync(file, content)

    expect(readCollectorState(file)).toEqual({})
  },
)
