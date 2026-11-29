import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';

export const indexName = '@3dtilesIndex1@';

// 3TZ orders path hashes by two little-endian unsigned words, low word first.
export function compareHash(a, b) {
  return Number(a.readBigUInt64LE() - b.readBigUInt64LE() || a.readBigUInt64LE(8) - b.readBigUInt64LE(8));
}

export function pack(entries) {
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
    createHash('md5').update(name).digest().copy(record);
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
