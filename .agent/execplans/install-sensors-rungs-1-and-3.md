# Install the duplication and secret sensors and the edit trigger

## Purpose and success

The maintainer wants the quality sensors of the reference repository `katacombs-kata-ts` (local checkout `$HOME/projects/katacombs-kata-ts`) in this repository. A sensor **detects** a problem, **coaches** with a guide keyed by a canonical finding id, and is **triggered** by something. The reference installs them as a ladder: rung 1 duplication (`jscpd`) and secrets (`gitleaks`); rung 2 structural lint (function and file length, complexity, parameters, nesting, statements, plus two custom rules); rung 3 the trigger (agent hooks that run the sensors after every edit and block until findings are fixed); rung 4 mutation testing and design review (out of scope).

The maintainer decided on 2026-12-24 to adopt them **as in the reference**: findings are errors, the edit hook blocks whenever a touched file has a finding, and existing findings are refactored away **before** a sensor is switched on, never silenced. Rung 2 cannot be switched on yet: with the thresholds calibrated during planning about 90 structural findings remain, concentrated in the collector core. This plan therefore installs rungs 1 and 3, which can be green now, and leaves rung 2 to follow-up plans (see "After this plan").

After this work:

- `npm run dup:sensor` and `npm run secret:sensor` print one line each (`SENSOR jscpd: PASS (0 findings)`, `SENSOR gitleaks: PASS (0 findings)`), print each finding with its guide when they fail, and print `UNAVAILABLE` (never `PASS`) when their tool could not run.
- `npm run verify`, and therefore CI, fails on any duplication finding.
- In a Claude Code session in this repository, an edit (through the edit tools or through `Bash`) that leaves a lint, duplication or secret finding in a touched file produces the roll call `EDIT SENSORS: eslint … · jscpd … · gitleaks …` with the findings and guides, and the hook exits 2 so Claude must address them.

## Context and limits

- Base: `main` at `4506a4c`, clean except this plan. Node 24 (`.nvmrc`); `gitleaks` 8.30.1 is on the maintainer's `PATH` (`$HOME/.local/bin/gitleaks`). No `.claude/`, `.agents/`, `.husky/`, `AGENTS.md` or `CLAUDE.md` exists in this repository today.
- Procedure and reasoning live in the reference: `.agents/skills/install-sensors/SKILL.md`, `INSTALL.md` and `SENSORS.md`. Read all three before starting. Copy files from the reference checkout; do not retype them. The skill's hard rules apply, in particular: prove each rung fired with a probe before the next, keep the guide indirection (guides keyed by canonical id), never silence a finding to pass, and report "wired" and "verified" separately.
- Source roots here: `src`, `scripts`, `docs/components` and `tests`. The documentation site is VitePress, so `docs/` is **not** wholly out of scope (unlike the reference, whose `OUT_OF_SCOPE` lists `docs`); only `docs/.vitepress/dist`, `docs/.vitepress/cache` and `docs/public/data` are generated.
- Generated or data paths that must stay out of every sensor: `node_modules`, `timeline-data`, `docs/public/data`, `docs/.vitepress/dist`, `docs/.vitepress/cache`, `imports`, `.timeline-state`, `test-results`, `playwright-report`, `reports`.
- `scripts/` already holds the collector (`scripts/timeline/**`, TypeScript run with `tsx`). The sensor glue is plain `.mjs` at the top of `scripts/`, as in the reference; it must pass this repository's existing ESLint configuration (`eslint.config.js`, typescript-eslint recommended and eslint-plugin-vue essential).
- Limits: no change to collector or interface behavior, `timeline-data/`, or `.github/workflows/` (CI already runs `npm run verify`). No Stop hook, no mutation testing, no design review, no Codex manifest (this repository is worked on with Claude Code only). No change to the ESLint rule set in this plan.

### Measurements taken during planning (2026-12-24, at `4506a4c`)

Recorded so the executor and the follow-up plans start from facts; the executor must re-measure before relying on them.

- Duplication, `jscpd` 5 on `src scripts docs/components tests` with formats `typescript,javascript,vue` and `minLines` 5: 40 clones at `minTokens` 50 (the reference value), 11 at 70, 4 at 100. Every clone found had both sides under `tests/`. `vue` is a supported format; the v5 CLI rejected `--gitignore --silent --absolute` as flags, so options belong in `.jscpd.json`, as in the reference.
- Secrets, `gitleaks dir` over `src scripts docs tests timeline-data .github` and the top-level Markdown files: 0 findings.
- Structural, for the follow-up plans: tightest value leaving fewer than about 20 findings today, with the reference value in parentheses. Production code: function length 40 lines (25) → 15; statements 25 (15) → 16; complexity 20 (5) → 17 production plus 1 test; parameters 4 (4) → 15; nesting depth 4 (2) → 10; file length 200 lines (150) → 5 production plus 9 test. Worst offenders: `scripts/timeline/normalize.ts:166` (complexity 170, 210 lines, 128 statements) and `scripts/timeline/adapters/snapshot-store.ts:336` (complexity 95). The custom rule `no-mocking-library` would report `vi.mock`/`vi.fn` in `tests/behavior/timeline-processing.test.ts`.

## Milestones

### 1. Rung 1: duplication and secret sensors, green and enforced

Copy verbatim from the reference: `scripts/sensor-report.mjs`, `scripts/sensor-guides.mjs`, `scripts/guides/` (all files: the catalogue is inert until later rungs), `scripts/jscpd-sensor.mjs`, `scripts/gitleaks-sensor.mjs`. Add `jscpd` `^5` as a dev dependency (`npm install --save-dev jscpd@^5`).

Adapt, and record each adaptation in Progress:

- `.jscpd.json` from the reference with `path` `["src", "scripts", "docs/components", "tests"]`, `format` `["typescript", "javascript", "vue"]`, `minTokens` **70** (calibrated; the reference runs 50, which is the next tightening step), `minLines` 5, and `ignore` covering the generated paths above.
- `jscpd-sensor.mjs` breaks the contract's rule 0 in the reference itself: when `node_modules/jscpd/run-jscpd.js` is missing or the run writes no report, it reports `PASS`. Make that case print `SENSOR jscpd: UNAVAILABLE (…reason…)` and exit nonzero. Prove it (probe D2 below).
- `.gitignore`: add `reports/`.
- `package.json` scripts: `dup:sensor` and `secret:sensor` exactly as in the reference, and append `npm run dup:sensor` to `verify` (after `lint`). Do not add `secret:sensor` to `verify`: GitHub's runner has no `gitleaks`, and the sensor would report `UNAVAILABLE` there; secrets are enforced by the edit hook (milestone 2).

Refactor the 11 clones that `minTokens` 70 reports, all inside `tests/`, until `npm run dup:sensor` passes. Rules for this refactor: test names, the number of tests and every assertion stay; extract shared arrange code into named helpers or fixtures in the same file or `tests/fixtures/`; follow the reference's guide for `duplicated-code` (it names the gaming moves to avoid). Record the unit and end to end test counts before and after; they must be equal (planning baseline: 124 unit tests in 12 files, 128 end to end tests).

Probes (record command and output; delete every probe file afterwards and confirm `git status` shows none):

- D1, duplication detected. Paste one identical block of at least 70 tokens and 5 lines into two new files under `tests/` and run `npm run dup:sensor`. Expected: `SENSOR jscpd: FAIL (1 findings)` (or more), the finding naming both files, and the `duplicated-code` guide under it; exit status nonzero.
- D2, a missing tool is not a pass. Temporarily rename `node_modules/jscpd/run-jscpd.js`, run `npm run dup:sensor`, restore it. Expected: `UNAVAILABLE`, nonzero exit; before the adaptation this printed `PASS (0 findings)`.
- S1, secret detected. Generate the credential exactly as the reference skill shows (`printf 'aws_access_key_id = AKIAWK1DLUBYG5EWOWSI\naws_secret_access_key = %s\n' "$(head -c 30 /dev/urandom | base64 | tr -d '\n=+/' | head -c 40)" > scratch-probe.txt`), run `npm run secret:sensor scratch-probe.txt` (or the sensor's default scope if it takes no argument), delete the file. Expected: `SENSOR gitleaks: FAIL`, value redacted, the `leaked-secret` guide; never use a published example key, which gitleaks allowlists.
- S2, a missing tool is not a pass. Run the sensor with `PATH` lacking `gitleaks`. Expected: `UNAVAILABLE`, not `PASS` (the reference already handles this; confirm it).

Validation: `npm run dup:sensor` and `npm run secret:sensor` print `PASS (0 findings)`; `npm run lint` and `npm run test:unit` exit 0 with the recorded test counts.

Acceptance: D1, D2, S1, S2 observed as expected; both sensors green; test counts unchanged.

### 2. Rung 3: the edit trigger in Claude Code

Copy from the reference, following the import graph so that every local import of a copied file is also copied (and nothing that is not imported): `scripts/edit-sensors.mjs`, `scripts/eslint-sensor-formatter.mjs`, `scripts/sensor-tier.mjs`, `scripts/session-ledger.mjs`, `scripts/ledger-path.mjs`, `scripts/node-runner.mjs`, `scripts/worktree-baseline.mjs`, `scripts/worktree-watch.mjs`, `scripts/git-changes.mjs`, `scripts/hook-io.mjs`, `scripts/sensor-liveness.mjs`, `.claude/hooks/post-edit-sensor.mjs`. Create `.claude/settings.json` with only the reference's `SessionStart` (`worktree-baseline.mjs`) and `PostToolUse` entries; the matcher must be `Edit|Write|MultiEdit|NotebookEdit|Bash` (the reference measured sessions whose edits all arrived through `Bash`). Do not add the reference's `Stop` hook: it runs rung 4.

Adapt `scripts/edit-sensors.mjs`, the one file that knows where it lives, and record each change:

- ESLint runs with this repository's own `eslint.config.js` (drop `--config ./eslint.edit.config.mjs`, which exists only for the reference's relaxed rules) and with `scripts/eslint-sensor-formatter.mjs`.
- No formatter: this repository has no Prettier, so remove `reformat()` and its note, as `INSTALL.md` ("What you must edit") allows.
- `LINTABLE`: `.js`, `.mjs`, `.ts`, `.vue`.
- `CLONE_SCANNED`: `src/`, `scripts/`, `docs/components/`, `tests/`. Check it twice: wrong, it reports `PASS` without scanning.
- `OUT_OF_SCOPE`: the generated and data paths listed in Context; do not exclude `docs/` wholesale.
- Check that the formatter maps this repository's rule ids sensibly: a rule with no canonical guide (for example an eslint-plugin-vue rule) must still print its finding, without a guide, rather than disappear. Record what you observed.

Add `AGENTS.md` (the contract file, the third and weakest trigger tier) with a short "Sensors" section adapted from the reference's: run `npm run verify` and `npm run secret:sensor` before calling work done; a failing sensor is unfinished work; never disable a rule, raise a threshold or add a suppression without the maintainer's explicit approval. Keep it short and specific to this repository; it must not restate the README or `OPERATIONS.md`.

Probes (record payload, command and output; delete probe files afterwards):

- T1, the hook reports and blocks. Create a duplicated block in two files under `tests/` (as D1) and run the hook as Claude Code would: pipe a PostToolUse payload naming the second file, for example `printf '{"session_id":"probe","tool_name":"Write","tool_input":{"file_path":"tests/probe-b.ts"}}' | node .claude/hooks/post-edit-sensor.mjs; echo "exit $?"`. Expected: the roll call `EDIT SENSORS: eslint … · jscpd FAIL · gitleaks …`, the finding with its guide, exit 2.
- T2, edits made through `Bash` are seen. Start a session baseline (`printf '{"session_id":"probe2"}' | node scripts/worktree-baseline.mjs`), create the duplicate with a shell redirection, then send a payload for a `Bash` tool call with no file path (`{"session_id":"probe2","tool_name":"Bash","tool_input":{"command":"cat > …"}}`). Expected: the same roll call and exit 2, which proves `worktree-watch.mjs` found the file.
- T3, a clean edit passes silently. Payload naming an existing, clean file. Expected: no roll call, exit 0.
- T4, the hook ran. After T1 to T3, `reports/ledger/.last-claude` exists with a fresh timestamp.

Coverage gap to record, not to close here: these probes run the hook script by hand. Whether Claude Code loads `.claude/settings.json` and fires it in a live session can only be observed in a new session after the branch is checked out; record it as **wired, not yet verified live**, for the review session to confirm.

Validation: T1 to T4 as expected; `npm run lint` exits 0 with the new `.mjs` files included.

Acceptance: the hook blocks on a finding in a touched file, including one written through `Bash`, passes a clean edit, and leaves the liveness stamp.

## Progress

- [x] Planning on 2026-12-24 at `4506a4c`: read the reference skill, `INSTALL.md`, `eslint.config.mjs`, `.jscpd.json`, `.claude/settings.json`, `.husky/pre-commit` and the trigger scripts; measured duplication, secrets and the structural distribution in this repository (see Context).
- [x] Maintainer approved this plan on 2026-12-24.
- [x] Milestone 1 (2026-12-24, branch `chore/install-sensors`). Node comes from nvm (`source ~/.nvm/nvm.sh && nvm use`); `npm` is not on the bare `PATH` of a noninteractive shell.
  - Copied verbatim from `katacombs-kata-ts` at `44cb39c`: `scripts/sensor-report.mjs`, `scripts/sensor-guides.mjs`, `scripts/guides/*.mjs` (9 files), `scripts/gitleaks-sensor.mjs`, `scripts/jscpd-sensor.mjs`. Installed `jscpd` `^5.4.4`.
  - Adaptations: `.jscpd.json` (paths `src scripts docs/components tests`, formats `typescript javascript vue`, `minTokens` 70, `minLines` 5, ignores for every generated path in Context plus `reports`); `.gitignore` gains `reports/`; `package.json` gains `dup:sensor` and `secret:sensor` as in the reference and `verify` runs `dup:sensor` right after `lint`; `scripts/jscpd-sensor.mjs` now reports `SENSOR jscpd: UNAVAILABLE (<reason>)` and exits 1 when `run-jscpd.js` is missing, the spawn errors, or no report was written.
  - Refactor of the 11 clones, tests only: `historical-import.test.ts` gains `archiveClient(repository, requests)`; `inline-context.test.ts` gains `branchState(overrides)`; `public-activity-acquisition.test.ts` gains `profile`, `legacySettled(searchFrom)`, `migrateFromStorageVersion3(store, root, manifest)` and `emptySearchClient(queries)`; `monthlyRequests` moved from two specs to `tests/fixtures/browser-data.ts`; `timeline-feed.spec.ts` gains `loadTwoMonthFeed`, `expectFirstBatch` and `expectEveryRowLoaded` (the same assertions, moved into named helpers reused by both scroll tests). Counts before and after: 124 unit tests in 12 files, 128 end to end tests; the two changed specs pass (50 runs across projects).
  - D1: two copies of a 7 line block in `tests/probe-a.ts` and `tests/probe-b.ts`, `npm run dup:sensor` → `SENSOR jscpd: FAIL (1 finding)`, `tests/probe-a.ts:1 ERROR duplicated-code`, `7 lines duplicated at tests/probe-b.ts:1`, then the `DUPLICATED-CODE` guide; exit 1. Probes deleted.
  - D2: with `run-jscpd.js` renamed, before the adaptation `SENSOR jscpd: PASS (0 findings)`, exit 0 (red); after it `SENSOR jscpd: UNAVAILABLE (node_modules/jscpd/run-jscpd.js is missing)`, exit 1. With the file replaced by an empty script: `SENSOR jscpd: UNAVAILABLE (jscpd wrote no report)`, exit 1. File restored.
  - S1: generated credential in `scratch-probe.txt`, `npm run -s secret:sensor scratch-probe.txt` → `SENSOR gitleaks: FAIL (1 finding)`, `scratch-probe.txt:2 ERROR generic-api-key`, value redacted, `LEAKED-SECRET` guide; exit 1. File deleted.
  - S2: `PATH` with only Node and `/usr/bin:/bin` → `SENSOR gitleaks: UNAVAILABLE`, exit 1.
  - Observed: `npm run secret:sensor` with no argument scans `.` including `node_modules`, about 5 s wall and 2 min CPU, and passes. The edit hook scans only touched files, so this cost is paid only by a manual run.
- [x] Milestone 2 (2026-12-24).
  - Copied verbatim: `scripts/eslint-sensor-formatter.mjs`, `sensor-tier.mjs`, `session-ledger.mjs`, `ledger-path.mjs`, `node-runner.mjs`, `worktree-baseline.mjs`, `worktree-watch.mjs`, `git-changes.mjs`, `hook-io.mjs`, `sensor-liveness.mjs`, `.claude/hooks/post-edit-sensor.mjs`; their local imports are all present and nothing else was copied. `.claude/settings.json` holds only `SessionStart` (`worktree-baseline.mjs`, timeout 10) and `PostToolUse` (matcher `Edit|Write|MultiEdit|NotebookEdit|Bash`, timeout 60).
  - `scripts/edit-sensors.mjs` adaptations: dropped `--config ./eslint.edit.config.mjs` (ESLint uses `eslint.config.js` with the sensor formatter); removed `prettierBin`, `reformat()` and `formattingNote()`; `LINTABLE` `.js .mjs .ts .vue`; `CLONE_SCANNED` `src/ scripts/ docs/components/ tests/` (matches `.jscpd.json`); `OUT_OF_SCOPE` `node_modules reports timeline-data imports .timeline-state test-results playwright-report docs/public/data docs/.vitepress/dist docs/.vitepress/cache`, not `docs/` wholesale.
  - Formatter mapping, observed with a probe `docs/components/ProbeVue.vue`: `@typescript-eslint/no-explicit-any` prints with the `UNTYPED-VALUE` guide; `vue/require-v-for-key`, which has no canonical guide, prints its finding with the fallback `SENSOR-CONTRACT` guide, so no finding disappears. Exit 2.
  - `AGENTS.md` created with a short "Sensors" section.
  - T1: `tests/probe-a.ts` and `tests/probe-b.ts` duplicated, payload `{"session_id":"probe","tool_name":"Write","tool_input":{"file_path":"tests/probe-b.ts"}}` → `EDIT SENSORS: eslint PASS · jscpd FAIL · gitleaks PASS`, the finding and the `DUPLICATED-CODE` guide, exit 2, 0.9 s wall.
  - T2: `worktree-baseline.mjs` with `{"session_id":"probe2"}`, probes written with shell redirection, payload `{"session_id":"probe2","tool_name":"Bash","tool_input":{"command":"cat block.ts > tests/probe-b.ts"}}` → the same roll call and finding, exit 2.
  - T3: payload naming `tests/fixtures/browser-data.ts` (clean) → no output, exit 0.
  - T4: `reports/ledger/.last-claude` written with the current epoch milliseconds.
  - Live firing: after `.claude/settings.json` was written, the running Claude Code session of this execution picked it up; `reports/ledger/<this session id>.worktree.json` and `.txt` appeared and `.last-claude` advanced after each tool call. So the PostToolUse hook is **verified live** for Claude Code. The SessionStart hook was not observed live (the session started before the file existed); `worktree-watch.mjs` tolerated the missing baseline. Confirm SessionStart in a fresh session.
  - Probe files and probe ledgers deleted.
- [x] Final validation (2026-12-24): `npm run verify` exit 0 (`SENSOR jscpd: PASS (0 findings)`, 124 unit tests, `timeline:validate`, docs build, 128 end to end tests); `npm run secret:sensor` → `SENSOR gitleaks: PASS (0 findings)`; no probe file in `git status --porcelain --untracked-files=all`; `git diff --check` exit 0 and no trailing whitespace in new files; `git diff --exit-code origin/main -- timeline-data .github/workflows src scripts/timeline docs/components` exit 0.
  - Wired and verified: rung 1 sensors (D1, D2, S1, S2), the hook script (T1 to T4), and the PostToolUse hook firing live in Claude Code. Wired, not verified live: the SessionStart baseline hook in a fresh session.

## Decisions

- **Errors, refactor before enabling, hook blocks as in the reference** (maintainer, 2026-12-24). The reference has no CI; its commit hook runs every sensor and it has zero findings. Here CI runs `npm run verify`, so a sensor joins `verify` only when it is green.
- **Rungs 1 and 3 now, rung 2 later.** Rung 2 needs about 90 structural findings refactored first, much of it in the collector core; that deserves its own plans and reviews. Rung 3 before rung 2 departs from the ladder's order, but the trigger is useful now: it runs the existing lint plus rung 1 on every edit. When rung 2 lands, the same hook runs it with no change to the trigger.
- **`minTokens` 70 instead of the reference's 50.** The reference skill requires calibrating to the code here (11 clones to fix at 70, 40 at 50). Tightening to 50 is a later step.
- **`secret:sensor` is not part of `verify`.** GitHub's runner has no `gitleaks`, so in CI it would only say `UNAVAILABLE`. Secrets are covered by the edit hook and by `AGENTS.md`. Adding a `gitleaks` install to the workflow is possible later and is outside this plan's limits.
- **No `sensors:doctor` yet.** The reference's doctor depends on the rung 4 Stop tier (`hook-budgets.mjs` imports the mutation and behavior sensors). Liveness is proven here by probe T4; the doctor comes with rung 4.

## Risks

- **False green.** A sensor that did not run must never print `PASS`. Probes D2, S2 and the `CLONE_SCANNED` check exist for this.
- **Hook cost and friction.** The hook runs after every edit and every `Bash` call in every session in this repository, including executor sessions; jscpd scans the source roots each time a scanned file changed (measured well under a second per run during planning, re-measure). Until rung 2, only existing lint, duplication and secret findings can block.
- **Test refactor weakening tests.** Mitigated by keeping names, counts and assertions, and recording counts before and after.

## After this plan

Rung 2, in follow-up plans, each refactoring one area to the calibrated thresholds in Context with tests unchanged, then enabling the six rules plus `no-commented-out-code` and `no-mocking-library` as errors in `eslint.config.js`, mapped through `scripts/eslint-sensor-formatter.mjs`. Suggested order: tests and small files first, then `scripts/timeline/synchronize.ts`, then `scripts/timeline/adapters/snapshot-store.ts`, then `scripts/timeline/normalize.ts`. Then tighten `minTokens` toward 50 and the thresholds toward the reference's.

## Validation

Executor obligations: recheck each expectation against the reference files and this repository separately from whether checks pass; record every probe's command and output and every adaptation in Progress; delete all probe files; report "wired" and "verified" separately, in particular the live firing of the hook.

Final validation, all must exit 0 (or print as stated):

- `npm run verify` (now including `npm run dup:sensor`)
- `npm run secret:sensor` prints `SENSOR gitleaks: PASS (0 findings)`
- `git status --porcelain --untracked-files=all` shows no probe file
- `git diff --check`
- `git diff --exit-code origin/main -- timeline-data .github/workflows src scripts/timeline docs/components`
