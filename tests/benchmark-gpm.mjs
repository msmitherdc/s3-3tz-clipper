import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { indexName, pack } from './fixtures/pack-3tz.mjs';

const [previous, current] = process.argv.slice(2);
assert.ok(current, 'Expected previous and current clipper binaries');
const asset = '2772481'; // Maxar Port Canaveral, provided for GPM v1.2 evaluation.
const maxBytes = 32 * 1024 * 1024;

async function download(url, token) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw Error(`Cesium ion asset ${asset}: HTTP ${res.status}`);
  const chunks = [];
  let length = 0;
  for await (const chunk of res.body) {
    length += chunk.length;
    if (length > maxBytes) throw Error('Sample exceeded 32 MiB response limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function hasGpm(bytes) {
  let offset = 0;
  if (bytes.toString('ascii', 0, 4) === 'b3dm' && bytes.length >= 28) {
    offset = 28;
    for (const i of [12, 16, 20, 24]) offset += bytes.readUInt32LE(i);
  }
  if (offset + 20 > bytes.length || bytes.toString('ascii', offset, offset + 4) !== 'glTF') return false;
  if (bytes.readUInt32LE(offset + 4) !== 2 || bytes.toString('ascii', offset + 16, offset + 20) !== 'JSON') return false;
  const end = offset + 20 + bytes.readUInt32LE(offset + 12);
  if (end > bytes.length) return false;
  const gltf = JSON.parse(bytes.toString('utf8', offset + 20, end));
  return !!(gltf.extensions?.NGA_gpm_local || gltf.meshes?.some(m => m.primitives.some(p => p.extensions?.NGA_gpm_local)));
}

async function sample() {
  if (process.env.GPM_SAMPLE_FILE) return readFileSync(process.env.GPM_SAMPLE_FILE);
  const token = process.env.CESIUM_ION_TOKEN;
  assert.ok(token, 'Set a read-only CESIUM_ION_TOKEN for asset 2772481');
  const endpoint = JSON.parse(await download(`https://api.cesium.com/v1/assets/${asset}/endpoint`, token));
  const root = new URL(endpoint.url);
  assert.ok(root.protocol === 'https:' && endpoint.accessToken, 'Expected an HTTPS ion tileset endpoint');
  const queue = [root], seen = new Set();
  for (let n = 0; queue.length && n < 48;) {
    const url = queue.shift();
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    const bytes = await download(url, endpoint.accessToken);
    n++;
    if (hasGpm(bytes)) return bytes;
    if (!/\.json$/i.test(url.pathname) && n !== 1) continue;
    function visit(tile) {
      for (const c of tile.contents ?? (tile.content ? [tile.content] : [])) {
        const uri = c.uri ?? c.url;
        if (!uri || /[{}]/.test(uri)) continue;
        const child = new URL(uri, url);
        if (child.origin === root.origin && /\.(glb|b3dm|json)$/i.test(child.pathname)) queue.push(child);
      }
      for (const child of tile.children ?? []) visit(child);
    }
    visit(JSON.parse(bytes).root);
  }
  throw Error('No explicit GPM-bearing GLB or b3dm in the bounded asset sample');
}

const payload = await sample();
assert.ok(hasGpm(payload), 'Expected NGA_gpm_local metadata, not just an extension declaration');
const ext = payload.toString('ascii', 0, 4) === 'b3dm' ? 'b3dm' : 'glb';
const keep = `keep.${ext}`, drop = `drop.${ext}`;
const region = (west, east) => ({ region: [west, 0, east, 0.01, 0, 100] });
const tile = (uri, west, east) => ({ boundingVolume: region(west, east), geometricError: 0, content: { uri } });
const manifest = { asset: { version: '1.1' }, geometricError: 100, root: { geometricError: 100, refine: 'REPLACE', boundingVolume: region(0, 0.03), children: [tile(keep, 0, 0.01), tile(drop, 0.02, 0.03)] } };
const scratch = mkdtempSync(join(tmpdir(), 'gpm-clip-'));
try {
  const archive = join(scratch, 'sample.3tz'), boundary = join(scratch, 'clip.json'), output = join(scratch, 'out.3tz');
  writeFileSync(archive, pack([['tileset.json', Buffer.from(JSON.stringify(manifest))], [keep, payload], [drop, payload]]));
  writeFileSync(boundary, JSON.stringify({ type: 'Polygon', coordinates: [[[0.1, 0.1], [0.2, 0.1], [0.2, 0.2], [0.1, 0.2], [0.1, 0.1]]] }));
  const times = [[], []];
  for (let round = 0; round < 4; round++) {
    for (const i of round % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      execFileSync(resolve([previous, current][i]), ['--key', archive, '--geojson', boundary, '--output', output], { stdio: 'pipe' });
      if (round) times[i].push(performance.now() - start);
      const entries = execFileSync('bsdtar', ['-tf', output], { encoding: 'utf8' }).trim().split('\n');
      assert.deepEqual(entries.sort(), [indexName, 'tileset.json', keep].sort());
      const extract = name => execFileSync('bsdtar', ['-xOf', output, name], { maxBuffer: maxBytes });
      assert.deepEqual(JSON.parse(extract('tileset.json')).root.children.map(c => c.content.uri), [keep]);
      assert.ok(payload.equals(extract(keep)), 'Retained GPM payload changed');
      rmSync(output);
    }
  }
  const median = a => a.toSorted((x, y) => x - y)[1].toFixed(2);
  const source = process.env.GPM_SAMPLE_FILE ? 'Local GPM sample' : `Maxar GPM v1.2 evaluation, ion ${asset}`;
  const summary = `${source}: ${payload.length} bytes, SHA-256 ${createHash('sha256').update(payload).digest('hex')}. Median local clip (3 runs): previous ${median(times[0])} ms; current ${median(times[1])} ms.\n`;
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
