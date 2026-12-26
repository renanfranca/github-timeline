#!/usr/bin/env node
// PostToolUse for Antigravity: edit tools report inline; run_command defers to PreInvocation.
import { mkdirSync, writeFileSync } from 'node:fs';

import { inspect } from '../../scripts/edit-sensors.mjs';
import { editedPaths, readHookPayload, sessionId } from '../../scripts/hook-io.mjs';
import { ledgerFile, ledgerRoot } from '../../scripts/ledger-path.mjs';
import { stamp } from '../../scripts/sensor-liveness.mjs';
import { record } from '../../scripts/session-ledger.mjs';
import { agentTierFires } from '../../scripts/sensor-tier.mjs';
import { changedSinceLastLook } from '../../scripts/worktree-watch.mjs';

function emit(result) {
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (!agentTierFires()) {
  emit({});
  process.exit(0);
}

const payload = await readHookPayload();
const id = sessionId(payload);

stamp('antigravity');
const verdict = inspect([...editedPaths(payload), ...changedSinceLastLook(id)]);

if (verdict) record(id, verdict.files);

if (!verdict || verdict.passed) {
  emit({});
} else if (payload.toolCall?.name === 'run_command') {
  mkdirSync(ledgerRoot, { recursive: true });
  writeFileSync(ledgerFile(id, '.pending-sensor.txt'), verdict.report);
  emit({});
} else {
  emit({
    overwriteResult:
      `File updated, but edit sensors failed. Fix these findings before moving on:\n\n${verdict.report}`,
  });
}
