import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [previous, current, localManifest] = process.argv.slice(2);
if (!current) throw Error('Usage: node tests/benchmark-region-pruning.mjs PREVIOUS_DRIVER CURRENT_DRIVER [MANIFEST]');
const url = 'https://assets.cms.plateau.reearth.io/assets/85/287c2c-3aef-4d97-873f-ce323360dfda/33100_okayama-shi_city_2025_citygml_1_op_bldg_3dtiles_33101_kita-ku_lod2/tileset.json';
const dir = mkdtempSync(join(tmpdir(), 'okayama-'));
try {
  const manifest = join(dir, 'tileset.json');
  if (localManifest) writeFileSync(manifest, readFileSync(localManifest));
  else execFileSync('curl', ['-fsSL', '--retry', '3', '--max-time', '90', '-o', manifest, url]);
  assert.equal(createHash('sha256').update(readFileSync(manifest)).digest('hex'), 'a6b8ec9be45d52ea8467c3ee822c4cd75364c9b861b870a5d45a737396966b16');
  const binaries = [previous, current].map(p => resolve(p));
  const times = [[], []];
  for (let round = 0; round <= 6; round++) {
    for (const i of round % 2 ? [1, 0] : [0, 1]) {
      const ms = Number(execFileSync(binaries[i], [manifest], { encoding: 'utf8' }).trim());
      assert.ok(Number.isFinite(ms) && ms > 0);
      if (round) times[i].push(ms);
    }
  }
  const summary = ['### Okayama region pruning (317 of 6,155 tiles retained)', '',
    '| Version | Mean ms/filter per batch (20 filters) | Median (ms) |', '|---|---|---:|'];
  for (const [i, label] of ['Previous', 'Current'].entries()) {
    const sorted = times[i].toSorted((a, b) => a - b);
    summary.push(`| ${label} | ${times[i].map(t => t.toFixed(3)).join(', ')} | ${((sorted[2] + sorted[3]) / 2).toFixed(3)} |`);
  }
  const text = `${summary.join('\n')}\n`;
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
