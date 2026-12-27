# GitHub Timeline

## Sensors

Run `npm run verify` before calling work done; a failing sensor is unfinished work, not a follow-up. `npm run verify` runs `lint:sensor`, `dup:sensor`, `docs:sensor`, `secret:sensor`, typecheck, unit and sensor tests, timeline validation, docs build and E2E tests. `secret:sensor` needs `gitleaks` on `PATH` and reports `UNAVAILABLE`, never `PASS`, without it.

In Claude Code (`.claude/settings.json`) and Antigravity (`.agents/hooks.json`), edit hooks silently reformat touched files with Prettier before running ESLint, duplication (`jscpd`) and secret (`gitleaks`) checks, including files written through shell commands (`Bash` in Claude Code, `run_command` in Antigravity). Claude Code blocks with exit code `2` until findings are fixed; Antigravity returns findings inline for `edit_file`/`write_file` and injects deferred `run_command` findings before the next model call via `PreInvocation`. Each finding prints a guide below it: follow it. Run `npm run sensors:doctor` to verify hook wiring and liveness.

Fix the cause a sensor names. Never disable a rule, lower a severity, raise a threshold, narrow a scan path or add a suppression without the maintainer's explicit approval.

The pending refactor list in `eslint.config.js` is empty; no file may be exempted without the maintainer's approval.
