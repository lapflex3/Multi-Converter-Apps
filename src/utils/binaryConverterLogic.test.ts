import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBinOutput,
  buildLua53BytecodeChunk,
  buildPowerShellScript,
  buildVhdxFromRawImage,
  buildWindowsBatchScript,
  buildWixMsiManifest,
  crc32c,
  inspectDiskImage,
} from './binaryConverterLogic';

test('crc32c matches standard Castagnoli test vector', () => {
  const vec = Buffer.from('123456789', 'ascii');
  assert.equal(crc32c(vec), 0xe3069283);
});

test('inspectDiskImage detects ISO9660 primary volume descriptor', () => {
  const iso = Buffer.alloc(0x8000 + 2048);
  iso[0x8000] = 0x01;
  iso.write('CD001', 0x8001, 'ascii');
  iso.write('LINUX_HOST', 0x8008, 'ascii');
  iso.write('REPOTOEXE_DEMO', 0x8028, 'ascii');
  iso.writeUInt32LE(64, 0x8050);

  const info = inspectDiskImage(iso, 'iso');
  assert.equal(info.isIso9660, true);
  assert.equal(info.volumeLabel, 'REPOTOEXE_DEMO');
  assert.equal(info.sectorSize, 2048);
  assert.equal(info.volumeSectors, 64);
});

test('inspectDiskImage detects Nero NER5 footer and extracts raw payload length', () => {
  const payload = Buffer.alloc(4096, 0x42);
  const footer = Buffer.alloc(12);
  footer.write('NER5', 0, 'ascii');
  footer.writeBigUInt64BE(BigInt(payload.length), 4);
  const nrg = Buffer.concat([payload, footer]);

  const info = inspectDiskImage(nrg, 'nrg');
  assert.equal(info.isNeroFooterDetected, true);
  assert.equal(info.neroVersion, 'NER5');
  assert.equal(info.payloadLength, 4096);
});

test('buildVhdxFromRawImage creates valid MS-VHDX v1.0 dynamic disk with verified CRCs', () => {
  const raw = Buffer.alloc(4096);
  raw.write('HELLO_DISK_SECTOR_TEST', 0, 'ascii');
  raw.write('SECOND_SECTOR', 512, 'ascii');

  const vhdx = buildVhdxFromRawImage(raw);
  assert.equal(vhdx.buffer.subarray(0, 8).toString('ascii'), 'vhdxfile');
  assert.equal(vhdx.buffer.subarray(0x010000, 0x010004).toString('ascii'), 'head');
  assert.equal(vhdx.buffer.subarray(0x030000, 0x030004).toString('ascii'), 'regi');
  assert.equal(vhdx.buffer.subarray(0x200000, 0x200008).toString('ascii'), 'metadata');
  assert.equal(vhdx.allocatedBlocks, 1);

  // Verify Header 1 CRC32C independently
  const h1Copy = Buffer.from(vhdx.buffer.subarray(0x010000, 0x010000 + 4096));
  const storedCrc1 = h1Copy.readUInt32LE(4);
  h1Copy.writeUInt32LE(0, 4);
  assert.equal(crc32c(h1Copy), storedCrc1);

  // Verify Region Table 1 CRC32C independently
  const r1Copy = Buffer.from(vhdx.buffer.subarray(0x030000, 0x030000 + 65536));
  const storedR1 = r1Copy.readUInt32LE(4);
  r1Copy.writeUInt32LE(0, 4);
  assert.equal(crc32c(r1Copy), storedR1);

  // Verify BAT entry 0 points to 4 MB offset (state=6)
  const bat0 = vhdx.buffer.readBigUInt64LE(0x300000);
  assert.equal(bat0 & 7n, 6n);
  assert.equal(bat0 >> 20n, 4n);

  // Verify raw payload bytes preserved intact at offset 4 MB
  assert.equal(vhdx.buffer.subarray(0x400000, 0x400000 + 22).toString('ascii'), 'HELLO_DISK_SECTOR_TEST');
});

test('buildBinOutput preserves raw bytes and adds R2EB container header', () => {
  const payload = Buffer.from('binary-test-123', 'utf8');
  const raw = buildBinOutput(payload, 'data.txt', 'raw');
  assert.deepEqual(raw.buffer, payload);
  assert.equal(raw.sha256.length, 64);

  const cont = buildBinOutput(payload, 'data.txt', 'container');
  assert.equal(cont.buffer.subarray(0, 4).toString('ascii'), 'R2EB');
  const metaLen = cont.buffer.readUInt32LE(4);
  const dataLen = cont.buffer.readUInt32LE(8);
  assert.equal(dataLen, payload.length);
  const meta = JSON.parse(cont.buffer.subarray(12, 12 + metaLen).toString('utf8'));
  assert.equal(meta.filename, 'data.txt');
  assert.equal(meta.sha256, raw.sha256);
});

test('buildLua53BytecodeChunk outputs valid Lua 5.3 signature and embedded payload', () => {
  const payload = Buffer.from('print("hello lua")', 'utf8');
  const { buffer, sha256 } = buildLua53BytecodeChunk(payload, 'script.lua');
  assert.deepEqual(buffer.subarray(0, 4), Buffer.from([0x1b, 0x4c, 0x75, 0x61]));
  assert.equal(buffer[4], 0x53); // Lua 5.3
  assert.equal(buffer[5], 0x00); // Format 0
  assert.ok(buffer.includes(payload));
  assert.ok(buffer.includes(Buffer.from(sha256, 'utf8')));
});

test('buildWindowsBatchScript generates valid CRLF .bat/.cmd with base64 payload', () => {
  const payload = Buffer.from('Hello Windows!', 'utf8');
  const bat = buildWindowsBatchScript(payload, 'test.txt', 'bat');
  assert.ok(bat.content.includes('\r\n'));
  assert.ok(bat.content.includes('certutil -decode'));
  assert.ok(bat.content.includes(payload.toString('base64')));

  const cmd = buildWindowsBatchScript(payload, 'test.txt', 'cmd');
  assert.ok(cmd.content.includes('setlocal EnableExtensions'));
});

test('buildPowerShellScript includes UTF-8 BOM, base64 payload, and SHA-256 check', () => {
  const payload = Buffer.from('Hello PowerShell!', 'utf8');
  const ps1 = buildPowerShellScript(payload, 'sample.txt');
  assert.equal(ps1.content.charCodeAt(0), 0xfeff);
  assert.ok(ps1.content.includes(ps1.sha256));
  assert.ok(ps1.content.includes(payload.toString('base64')));
});

test('buildWixMsiManifest generates valid WiX v4 XML escaping special characters', () => {
  const res = buildWixMsiManifest('App & Tools', 'my&file.exe', 'ABCDEF');
  assert.ok(res.wxs.includes('<Wix xmlns="http://wixtoolset.org/schemas/v4/wxs">'));
  assert.ok(res.wxs.includes('App &amp; Tools'));
  assert.ok(res.wxs.includes('my_file.exe'));
  assert.ok(res.buildBat.includes('wix build product.wxs'));
});
