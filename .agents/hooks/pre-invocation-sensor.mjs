#!/usr/bin/env node
// PreInvocation for Antigravity: delivers deferred sensor findings from run_command edits.
import { existsSync, readFileSync, rmSync } from 'node:fs';

import { readHookPayload, sessionId } from '../../scripts/hook-io.mjs';
import { ledgerFile } from '../../scripts/ledger-path.mjs';
import { agentTierFires } from '../../scripts/sensor-tier.mjs';

function emit(result) {
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (!agentTierFires()) {
  emit({});
  process.exit(0);
}

const payload = await readHookPayload();
const pending = ledgerFile(sessionId(payload), '.pending-sensor.txt');

if (!existsSync(pending)) {
  emit({});
  process.exit(0);
}

const report = readFileSync(pending, 'utf8').trim();
rmSync(pending, { force: true });

if (!report) {
  emit({});
  process.exit(0);
}

emit({
  injectSteps: [
    {
      systemMessage: {
        systemMessage:
          `Edit sensors failed on files modified by the last command. Fix these findings before moving on:\n\n${report}`,
      },
    },
  ],
});
