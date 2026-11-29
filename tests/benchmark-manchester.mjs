import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { indexName, pack } from './fixtures/pack-3tz.mjs';

const [zip, previous, current] = process.argv.slice(2).map(p => resolve(p));
assert.ok(current, 'Usage: node tests/benchmark-manchester.mjs ION_EXPORT.zip PREVIOUS_BINARY CURRENT_BINARY');
const polygon = fileURLToPath(new URL('./fixtures/manchester-nh-downtown.geojson', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'manchester-'));
const unpack = (file, dest) => {
  mkdirSync(dest);
  execFileSync('bsdtar', ['-xf', file, '-C', dest]);
};
const tiles = paths => paths.filter(p => /\.(glb|b3dm|i3dm|pnts|cmpt)$/i.test(p)).sort();
try {
  const src = join(tmp, 'src'), input = join(tmp, 'input.3tz'), output = join(tmp, 'output.3tz'), dest = join(tmp, 'out');
  unpack(zip, src);
  const roots = readdirSync(src, { recursive: true }).filter(p => /(^|\/)tileset\.json$/.test(p)).sort((a,b) => a.split('/').length - b.split('/').length);
  assert.ok(roots.length && (!roots[1] || roots[0].split('/').length < roots[1].split('/').length), 'Expected one top-level tileset.json');
  const root = dirname(join(src, roots[0]));
  const files = readdirSync(root, { recursive: true }).filter(p => p !== indexName && statSync(join(root, p)).isFile());
  assert.ok(files.reduce((s,p) => s + statSync(join(root,p)).size, 0) < 1024 ** 3, 'Export exceeds 1 GiB in-memory fixture limit');
  writeFileSync(input, pack(files.map(p => [p, readFileSync(join(root, p))])));
  const sourceTiles = tiles(files), elapsed = [[], []];
  let selected;
  for (let round = 0; round < 4; ++round) {
    for (const i of round % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      execFileSync([previous,current][i], ['--key', input, '--geojson', polygon, '--output', output, '--concurrency', '20']);
      if (round) elapsed[i].push(performance.now() - start);
      unpack(output, dest);
      const outputFiles = readdirSync(dest, {recursive: true}).filter(p => statSync(join(dest,p)).isFile());
      const kept = tiles(outputFiles);
      assert.ok(kept.length, 'No retained explicit tile payloads');
      assert.ok(outputFiles.includes('tileset.json') && statSync(join(dest,indexName)).size === (outputFiles.length - 1) * 24, 'Missing root or invalid index size');
      for (const p of kept) assert.ok(readFileSync(join(root,p)).equals(readFileSync(join(dest,p))), `Changed tile: ${p}`);
      if (selected) assert.deepEqual(kept, selected); else selected = kept;
      rmSync(dest, {recursive:true}); rmSync(output);
    }
  }
  const medians = elapsed.map(a => a.sort((a,b) => a-b)[1].toFixed(2));
  console.log(`Manchester downtown: kept ${selected.length}/${sourceTiles.length} payloads; previous/current median ${medians.join(' / ')} ms. © OpenStreetMap contributors.`);
} finally {
  rmSync(tmp, {recursive:true, force:true});
}
