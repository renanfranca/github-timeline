import type { TimelineEvent } from '../../src/timeline/events'

import { opening } from './activity'

// The same opening, as sources describe it with and without the repository number.
export function unnumberedOpening(number = 7): TimelineEvent {
  return opening({
    id: `repo:example/project:pr_opened:${number}`,
    repository: { name: 'example/project' },
    resource: { number },
    url: `https://github.com/example/project/pull/${number}`,
    sourceRefs: [{ source: 'rest-search', id: `pr:${number}:opened` }],
  })
}

export function numberedOpening(repository: number, number = 7): TimelineEvent {
  return {
    ...unnumberedOpening(number),
    id: `repo:${repository}:pr_opened:${number}`,
    repository: { id: repository, name: 'example/project' },
    sourceRefs: [{ source: 'rest-events', id: `${repository}${number}` }],
  }
}
