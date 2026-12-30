import { describe, expect, it } from 'vitest'

import { isModifiedClick } from '../../docs/components/timeline/modified-click'

const plainClick = { metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }

describe('clicks on timeline links', () => {
  it('treats a click without modifier keys as plain', () => {
    expect(isModifiedClick(plainClick)).toBe(false)
  })

  it.each(['metaKey', 'ctrlKey', 'shiftKey', 'altKey'])(
    'leaves a click with %s to the browser',
    (key) => {
      expect(isModifiedClick({ ...plainClick, [key]: true })).toBe(true)
    },
  )
})
