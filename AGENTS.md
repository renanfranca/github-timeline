# GitHub Timeline

## Sensors

Run `npm run verify` and `npm run secret:sensor` before calling work done; a failing sensor is unfinished work, not a follow-up. `secret:sensor` needs `gitleaks` on `PATH` and reports `UNAVAILABLE`, never `PASS`, without it.

In Claude Code, `.claude/settings.json` runs ESLint, duplication (`jscpd`) and secret (`gitleaks`) checks on the files each edit touches, including files written through `Bash`, and blocks until their findings are fixed. Each finding prints a guide below it: follow it.

Fix the cause a sensor names. Never disable a rule, lower a severity, raise a threshold, narrow a scan path or add a suppression without the maintainer's explicit approval.

The pending refactor list in `eslint.config.js` only shrinks: adding a file to it needs the maintainer's approval.
