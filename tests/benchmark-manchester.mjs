import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { indexName } from './fixtures/pack-3tz.mjs';

const [input, previous, current] = process.argv.slice(2).map(p => resolve(p));
assert.ok(current, 'Usage: node tests/benchmark-manchester.mjs Manchester.3tz PREVIOUS_BINARY CURRENT_BINARY');
assert.equal(createHash('sha256').update(readFileSync(input)).digest('hex'),
  '8906009dc6bb54c81ac2120dd17136c547893afd8d8e79f47b6e9a9c3aa1e3da', 'Unexpected Manchester fixture');
const polygon = fileURLToPath(new URL('./fixtures/manchester-nh-downtown.geojson', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'manchester-'));
const unpack = (file, dest) => {
  mkdirSync(dest);
  execFileSync('bsdtar', ['-xf', file, '-C', dest]);
};
const tiles = paths => paths.filter(p => /\.(glb|b3dm|i3dm|pnts|cmpt)$/i.test(p)).sort();
function referencedTiles(tile, intersects = () => true) {
  if (!intersects(tile.boundingVolume.region)) return [];
  return [...(tile.content ? [tile.content.uri] : []),
    ...(tile.children ?? []).flatMap(child => referencedTiles(child, intersects))];
}

function verifyIndex(archive, index, names) {
  const entries = names.filter(p => p !== indexName).map(p => ({ p, hash: createHash('md5').update(p).digest() }));
  entries.sort((a, b) => Number(a.hash.readBigUInt64LE(0) - b.hash.readBigUInt64LE(0)) ||
    Number(a.hash.readBigUInt64LE(8) - b.hash.readBigUInt64LE(8)));
  assert.equal(index.length, entries.length * 24);
  for (const [i, { p, hash }] of entries.entries()) {
    assert.deepEqual(index.subarray(i * 24, i * 24 + 16), hash);
    const offset = Number(index.readBigUInt64LE(i * 24 + 16));
    assert.equal(archive.readUInt32LE(offset), 0x04034b50);
    assert.equal(archive.toString('utf8', offset + 30, offset + 30 + archive.readUInt16LE(offset + 26)), p);
  }
}

try {
  const root = join(tmp, 'src'), output = join(tmp, 'output.3tz'), dest = join(tmp, 'out');
  unpack(input, root);
  const files = readdirSync(root, { recursive: true });
  const sourceTiles = tiles(files), elapsed = [[], []];
  const ring = JSON.parse(readFileSync(polygon)).coordinates[0];
  const radians = axis => ring.map(point => point[axis] * Math.PI / 180);
  const xs = radians(0), ys = radians(1);
  const source = JSON.parse(readFileSync(join(root, 'tileset.json')));
  // Both the clip and the fixture's regions are axis-aligned lon/lat rectangles.
  const selected = referencedTiles(source.root, ([w,s,e,n]) => w <= Math.max(...xs) && e >= Math.min(...xs) &&
    s <= Math.max(...ys) && n >= Math.min(...ys)).sort();
  assert.ok(selected.length > 0 && selected.length < sourceTiles.length, 'Expected a selective downtown clip');
  for (let round = 0; round < 4; ++round) {
    for (const i of round % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      execFileSync([previous,current][i], ['--key', input, '--geojson', polygon, '--output', output, '--concurrency', '20']);
      if (round) elapsed[i].push(performance.now() - start);
      unpack(output, dest);
      const outputFiles = readdirSync(dest, {recursive: true}).filter(p => statSync(join(dest,p)).isFile());
      const kept = tiles(outputFiles);
      assert.deepEqual(kept, selected);
      assert.deepEqual(referencedTiles(JSON.parse(readFileSync(join(dest, 'tileset.json'))).root).sort(), selected);
      verifyIndex(readFileSync(output), readFileSync(join(dest, indexName)), outputFiles);
      for (const p of kept) assert.ok(readFileSync(join(root,p)).equals(readFileSync(join(dest,p))), `Changed tile: ${p}`);
      rmSync(dest, {recursive:true}); rmSync(output);
    }
  }
  const medians = elapsed.map(a => a.sort((a,b) => a-b)[1].toFixed(2));
  console.log(`Manchester downtown: kept ${selected.length}/${sourceTiles.length} payloads; previous/current median ${medians.join(' / ')} ms. © OpenStreetMap contributors.`);
} finally {
  rmSync(tmp, {recursive:true, force:true});
}
