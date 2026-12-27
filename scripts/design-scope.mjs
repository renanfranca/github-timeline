import { present, projectPaths } from './behavior-scope.mjs'

const REVIEWED_ROOT = /^(src|scripts|docs\/components|tests)\//
const REVIEWED_EXT = /\.(ts|mjs|js|vue)$/
const SCRATCH = /^tests\/scratch\/|__sensor-fixture__/
const PROSE = /\.md$/
const EXECPLAN = /^\.agent\/execplans\//

// Only source triggers a review; prose comes along so questions 10 to 12 have something to read.
export function reviewable(files) {
  return present(projectPaths(files)).filter(
    (file) => REVIEWED_ROOT.test(file) && REVIEWED_EXT.test(file) && !SCRATCH.test(file),
  )
}

export function proseChanged(files) {
  return present(projectPaths(files)).filter(
    (file) => PROSE.test(file) && !EXECPLAN.test(file),
  )
}

export function reviewScope(files) {
  return { source: reviewable(files), prose: proseChanged(files) }
}
