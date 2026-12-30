import { setImmediate } from 'node:timers/promises'

import { afterEach } from 'vitest'

// Synchronous sensor runs starve Vitest's messages, which it gives up on after 60 s.
afterEach(() => setImmediate())
