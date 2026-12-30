# GitHub Timeline

## Sensors

Run `npm run verify` before calling work done; a failing sensor is unfinished work, not a follow-up. `npm run verify` runs `lint:sensor`, `dup:sensor`, `docs:sensor`, `secret:sensor`, typecheck, unit and sensor tests, `behavior:sensor`, timeline validation, docs build and E2E tests. `secret:sensor` needs `gitleaks` on `PATH` and reports `UNAVAILABLE`, never `PASS`, without it.

In Claude Code (`.claude/settings.json`) and Antigravity (`.agents/hooks.json`), edit hooks silently reformat touched files with Prettier before running ESLint, duplication (`jscpd`) and secret (`gitleaks`) checks, including files written through shell commands (`Bash` in Claude Code, `run_command` in Antigravity). Claude Code blocks with exit code `2` until findings are fixed; Antigravity returns findings inline for `edit_file`/`write_file` and injects deferred `run_command` findings before the next model call via `PreInvocation`. Each finding prints a guide below it: follow it. At the end of a turn, the `Stop` hook runs the cheap tier, then `behavior:sensor` (Stryker mutation testing over changed production TypeScript files, excluding `scripts/timeline/cli.ts` and `.vue` components), and once both pass gates a once-per-session inferential design review via `.agents/skills/design-sensor/SKILL.md` (`npm run design:scope`, `npm run design:review`, `npm run design:report`). `.husky/pre-commit` formats staged files with Prettier and runs `npm run check` (`SENSORS=git` or default) or `npm run check:behavioral` after proving agent hooks ran (`SENSORS=agent`). Run `npm run sensors:doctor` to verify hook wiring, commit gate, Stop timeouts and liveness.

Heavy scripts (full checks, test suites, mutation runs) start in a systemd CPU group of their own, so they use a free machine in full and share a busy one evenly with other projects. A new heavy script enters the group by itself: a Node script calls `enterOwnCpuGroup()` from `scripts/cpu-group.mjs` in its entry point, and a `package.json` command that starts another tool goes through `scripts/cpu-share.sh`. Without systemd, as may happen in CI, they run normally.

Fix the cause a sensor names. Never disable a rule, lower a severity, raise a threshold, narrow a scan path or add a suppression without the maintainer's explicit approval.

The pending refactor list in `eslint.config.js` is empty; no file may be exempted without the maintainer's approval.
