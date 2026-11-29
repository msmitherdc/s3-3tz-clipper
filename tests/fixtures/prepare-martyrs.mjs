// Node 22.2+ and unzip. Defaults to target/perf-fixtures; keep CI output outside the Cargo cache:
// node tests/fixtures/prepare-martyrs.mjs --output-dir "${RUNNER_TEMP:?}/perf-fixtures"
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { crc32 } from 'node:zlib';

const revision = '16930fb4bfad4acd668bb0cb4d79b59aa89692a5';
const source = `https://raw.githubusercontent.com/graffkevin/isard-data/${revision}/splats/martyrs/`;
const { values } = parseArgs({ options: {
  'output-dir': { type: 'string', default: 'target/perf-fixtures' },
  'large': { type: 'boolean', default: false },
} });
const destination = values['output-dir'];
const indexName = '@3dtilesIndex1@';
const digest = (algorithm, data) => createHash(algorithm).update(data).digest();

async function download(name) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(source + name, { signal: AbortSignal.timeout(90000) });
      if (!res.ok) throw Error(`${name}: HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (error) {
      if (attempt === 4) throw error;
      await delay(1000 * 2 ** attempt);
    }
  }
}

function collect(tile, names) {
  if (tile.content) {
    const name = tile.content.uri;
    assert.match(name, /^tiles\/[a-z0-9-]+\.glb$/);
    names.add(name);
  }
  for (const child of tile.children ?? []) collect(child, names);
}

// 3TZ orders path hashes by two little-endian unsigned words, low word first.
function compareHash(a, b) {
  return Number(a.readBigUInt64LE() - b.readBigUInt64LE() || a.readBigUInt64LE(8) - b.readBigUInt64LE(8));
}

function pack(entries) {
  const parts = [], directory = [], records = [];
  let offset = 0;
  function append(name, bytes) {
    const key = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(33, 12); // Fixed DOS date: 1980-01-01.
    local.writeUInt32LE(crc32(bytes), 14);
    local.writeUInt32LE(bytes.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(key.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4, 30);
    central.writeUInt32LE(offset, 42);
    directory.push(central, key);
    parts.push(local, key, bytes);
    offset += local.length + key.length + bytes.length;
  }
  for (const [name, bytes] of entries) {
    const record = Buffer.alloc(24);
    digest('md5', name).copy(record);
    record.writeBigUInt64LE(BigInt(offset), 16);
    records.push(record);
    append(name, bytes);
  }
  append(indexName, Buffer.concat(records.sort(compareHash)));
  const cd = Buffer.concat(directory), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length + 1, 8);
  end.writeUInt16LE(entries.length + 1, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

function verify(path, entries) {
  execFileSync('unzip', ['-tqq', path]); // Test central directory, decompression and every CRC.
  const names = execFileSync('unzip', ['-Z1', path], { encoding: 'utf8' }).trimEnd().split('\n');
  assert.deepEqual(names, [...entries.map(([name]) => name), indexName]);
  const bytes = readFileSync(path);
  const index = execFileSync('unzip', ['-p', path, indexName]);
  assert.equal(index.length, entries.length * 24);
  const expected = new Map(entries);
  for (let i = 0; i < index.length; i += 24) {
    const record = index.subarray(i, i + 24);
    if (i) assert(compareHash(index.subarray(i - 24, i), record) < 0);
    const pos = Number(record.readBigUInt64LE(16));
    assert.equal(bytes.readUInt32LE(pos), 0x04034b50);
    assert.equal(bytes.readUInt16LE(pos + 8), 0);
    const end = pos + 30 + bytes.readUInt16LE(pos + 26);
    const name = bytes.toString('utf8', pos + 30, end);
    assert(record.subarray(0, 16).equals(digest('md5', name)));
    const start = end + bytes.readUInt16LE(pos + 28);
    assert(bytes.subarray(start, start + bytes.readUInt32LE(pos + 18)).equals(expected.get(name)));
    assert(expected.delete(name));
  }
  assert.equal(expected.size, 0);
  return digest('sha256', bytes).toString('hex');
}

const manifest = await download('tileset.json');
const names = new Set();
collect(JSON.parse(manifest).root, names);
assert.equal(names.size, 770);
const entries = [['tileset.json', manifest]];
const ordered = [...names].sort();
for (let i = 0; i < ordered.length; i += 12) {
  entries.push(...await Promise.all(ordered.slice(i, i + 12).map(async name => {
    const bytes = await download(name);
    assert.equal(bytes.toString('ascii', 0, 4), 'glTF');
    assert.equal(bytes.readUInt32LE(4), 2);
    assert.equal(bytes.readUInt32LE(8), bytes.length);
    return [name, bytes];
  })));
}
mkdirSync(destination, { recursive: true });
const stage = mkdtempSync(join(destination, '.martyrs-'));
try {
  const path = join(stage, 'martyrs.3tz');
  writeFileSync(path, pack(entries));
  const sha = verify(path, entries);
  assert.equal(sha, '088f73dcfb61326177bb84603b213bf7da278b82f85033c69f59b98dec2f8897');
  copyFileSync(new URL('./martyrs.NOTICE.txt', import.meta.url), join(destination, 'martyrs.NOTICE.txt'));
  renameSync(path, join(destination, 'martyrs.3tz'));
  console.log(`${sha}  ${destination}/martyrs.3tz`);
  if (values.large) {
    // Distinct paths force distinct fetch, compression and index operations, even for identical bytes.
    const large = JSON.parse(manifest);
    const { boundingVolume, geometricError, refine, transform } = large.root;
    const children = [];
    const payloads = [];
    for (let i = 0; i < 4; i++) {
      const prefix = `copy-${i}/`;
      const root = structuredClone(large.root);
      delete root.transform;
      function prefixUris(tile) {
        if (tile.content) tile.content.uri = prefix + tile.content.uri;
        for (const child of tile.children ?? []) prefixUris(child);
      }
      prefixUris(root);
      children.push(root);
      for (const [name, bytes] of entries.slice(1)) payloads.push([prefix + name, bytes]);
    }
    large.root = { boundingVolume, geometricError, refine, transform, children };
    const expanded = [['tileset.json', Buffer.from(JSON.stringify(large))], ...payloads];
    const largePath = join(stage, 'martyrs-4x.3tz');
    writeFileSync(largePath, pack(expanded));
    const largeSha = verify(largePath, expanded);
    assert.equal(largeSha, 'd094aa6f83ead4a59d452ab1963482b2e2d7874fcfd345374969e82decd8325d');
    renameSync(largePath, join(destination, 'martyrs-4x.3tz'));
    console.log(`${largeSha}  ${destination}/martyrs-4x.3tz`);
  }
} finally {
  rmSync(stage, { recursive: true, force: true });
}
