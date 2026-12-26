# GitHub Timeline

## Sensors

Run `npm run verify` and `npm run secret:sensor` before calling work done; a failing sensor is unfinished work, not a follow-up. `secret:sensor` needs `gitleaks` on `PATH` and reports `UNAVAILABLE`, never `PASS`, without it.

In Claude Code (`.claude/settings.json`) and Antigravity (`.agents/hooks.json`), edit hooks run ESLint, duplication (`jscpd`) and secret (`gitleaks`) checks on the files each edit touches, including files written through shell commands (`Bash` in Claude Code, `run_command` in Antigravity). Claude Code blocks with exit code `2` until findings are fixed; Antigravity returns findings inline for `edit_file`/`write_file` and injects deferred `run_command` findings before the next model call via `PreInvocation`. Each finding prints a guide below it: follow it.

Fix the cause a sensor names. Never disable a rule, lower a severity, raise a threshold, narrow a scan path or add a suppression without the maintainer's explicit approval.

The pending refactor list in `eslint.config.js` only shrinks: adding a file to it needs the maintainer's approval.
