import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

const [fixture, previous, current] = process.argv.slice(2, 5).map(path => resolve(path));
const expectedTiles = Number(process.argv[5] ?? 770);
if (!current || ![770, 3080].includes(expectedTiles)) throw new Error('Usage: node tests/benchmark-martyrs.mjs FIXTURE PREVIOUS_BINARY CURRENT_BINARY [770|3080]');
const scratch = mkdtempSync(join(tmpdir(), 'martyrs-bench-'));
const runs = [[], []];
const labels = ['Previous', 'Current'];
const binaries = [previous, current];

function run(cmd, args) {
  const result = spawnSync(cmd, args, { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${cmd}: ${result.signal ?? result.status}\n${result.stdout}\n${result.stderr}`);
}

function contentTree(tile) {
  return [tile.content, tile.contents, (tile.children ?? []).map(contentTree)];
}

function unpack(archive, dest) {
  mkdirSync(dest);
  run('bsdtar', ['-xf', archive, '-C', dest]);
}

try {
  const source = join(scratch, 'source');
  unpack(fixture, source);
  const paths = readdirSync(source, { recursive: true }).filter(p => p.endsWith('.glb')).sort();
  assert.equal(paths.length, expectedTiles);
  const manifest = JSON.parse(readFileSync(join(source, 'tileset.json')));
  const boundary = join(scratch, 'paris.geojson');
  writeFileSync(boundary, JSON.stringify({ type: 'Polygon', coordinates: [
    [[2.33, 48.84], [2.37, 48.84], [2.37, 48.87], [2.33, 48.87], [2.33, 48.84]],
  ] }));
  const archive = join(scratch, 'out.3tz');
  // One warm-up per binary, then three measured pairs with alternating first runner.
  for (let round = 0; round < 4; round++) {
    for (const version of round % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      run(binaries[version], ['--key', fixture, '--geojson', boundary, '--output', archive, '--concurrency', '20']);
      const seconds = (performance.now() - start) / 1000;
      if (round) runs[version].push(seconds);
      const output = join(scratch, 'output');
      unpack(archive, output);
      assert.deepEqual(readdirSync(output, { recursive: true }).filter(p => p.endsWith('.glb')).sort(), paths);
      const clipped = JSON.parse(readFileSync(join(output, 'tileset.json')));
      assert.deepEqual(clipped.extensions, manifest.extensions);
      assert.deepEqual(clipped.extensionsUsed, manifest.extensionsUsed);
      assert.deepEqual(contentTree(clipped.root), contentTree(manifest.root));
      for (const path of paths) {
        assert.ok(readFileSync(join(source, path)).equals(readFileSync(join(output, path))), `Changed payload: ${path}`);
      }
      assert.equal(readFileSync(join(output, '@3dtilesIndex1@')).length, (paths.length + 1) * 24);
      rmSync(output, { recursive: true });
      rmSync(archive);
    }
  }
  const median = values => [...values].sort((a, b) => a - b)[1];
  const summary = [`### Paris Martyrs local clipping (${expectedTiles} GLBs, 20 workers)`, '',
    '| Version | Wall time (s), 3 runs | Median (s) |', '|---|---|---:|',
    ...runs.map((values, i) => `| ${labels[i]} | ${values.map(v => v.toFixed(3)).join(', ')} | ${median(values).toFixed(3)} |`),
    '', `Current / previous median: ${(median(runs[1]) / median(runs[0])).toFixed(3)}× (lower is faster).`, ''].join('\n');
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
