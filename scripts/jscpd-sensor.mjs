import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

import { guides } from './sensor-guides.mjs';
import { coach, sensorReport } from './sensor-report.mjs';

const projectRoot = path.resolve(import.meta.dirname, '..');
const jscpdBin = path.join(projectRoot, 'node_modules', 'jscpd', 'run-jscpd.js');
const reportRoot = path.join(projectRoot, 'reports', 'jscpd', String(process.pid));
const reportPath = path.join(reportRoot, 'jscpd-report.json');

const UNAVAILABLE = (reason) =>
  [
    `SENSOR jscpd: UNAVAILABLE (${reason})`,
    '',
    '  jscpd did not run, so nothing here has been scanned for duplication.',
    '  A scanner that cannot run must never report green.',
    '  Reinstall it if missing: npm install',
    '',
  ].join('\n');

function detectClones(targets) {
  if (!existsSync(jscpdBin)) return { unavailable: `${path.relative(projectRoot, jscpdBin)} is missing` };

  rmSync(reportRoot, { recursive: true, force: true });
  const result = spawnSync(process.execPath, [jscpdBin, ...targets, '--output', reportRoot], {
    cwd: projectRoot,
    stdio: 'ignore',
  });

  if (result.error) return { unavailable: result.error.message };
  if (!existsSync(reportPath)) return { unavailable: 'jscpd wrote no report' };

  const found = JSON.parse(readFileSync(reportPath, 'utf8')).duplicates ?? [];
  rmSync(reportRoot, { recursive: true, force: true });

  return { found };
}

function locate(file) {
  return `${path.relative(projectRoot, file.name)}:${file.start}`;
}

const duplicationGuide = {
  name: 'duplicated-code',
  text: guides['duplicated-code'],
  kernel: 'find what varies, parameterise it',
};

function formatDuplicate(duplicate, _index, coached) {
  return [
    `${locate(duplicate.firstFile)} ERROR duplicated-code`,
    `  ${duplicate.lines ?? 0} lines duplicated at ${locate(duplicate.secondFile)}`,
    coach(duplicationGuide, coached),
  ].join('\n');
}

const detection = detectClones(process.argv.slice(2));

if (detection.unavailable) {
  process.stdout.write(UNAVAILABLE(detection.unavailable));
  process.exitCode = 1;
} else {
  const coached = new Set();
  const findings = detection.found.map((duplicate, index) =>
    formatDuplicate(duplicate, index, coached),
  );

  process.stdout.write(sensorReport('jscpd', findings));
  process.exitCode = findings.length === 0 ? 0 : 1;
}
