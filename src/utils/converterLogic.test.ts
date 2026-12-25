import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bomRowsToFileContent,
  escapeXml,
  extractTextFromDocxXml,
  normalizeRowsToBom,
  parseHtmlToRows,
  parsePeHeader,
  parseTextToRows,
  parseXmlToRows,
  rasterToGerber,
  rasterToKiCadSch,
  rasterToSvg,
  rowsToSvgDocument,
} from './converterLogic';

function makeTestRgba(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const isDark = x >= 1 && x <= 2 && y === 1;
      const val = isDark ? 10 : 250;
      buf[idx] = val;
      buf[idx + 1] = val;
      buf[idx + 2] = val;
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

test('rasterToSvg generates merged vector rect elements', () => {
  const rgba = makeTestRgba(4, 3);
  const svg = rasterToSvg(rgba, 4, 3, { colorMode: 'mono', title: 'Test' });
  assert.match(svg, /<svg /);
  assert.match(svg, /<rect x="1" y="1" width="2" height="1"\/>/);
});

test('rasterToGerber generates valid RS-274X Gerber commands', () => {
  const rgba = makeTestRgba(4, 3);
  const gbr = rasterToGerber(rgba, 4, 3, { maxWidthMm: 40, title: 'pcb.bmp' });
  assert.match(gbr, /%FSLAX46Y46\*%/);
  assert.match(gbr, /%MOMM\*%/);
  assert.match(gbr, /%ADD10C,/);
  assert.match(gbr, /D02\*/);
  assert.match(gbr, /D01\*/);
  assert.match(gbr, /M02\*/);
});

test('rasterToKiCadSch generates valid EESchema v4 content', () => {
  const rgba = makeTestRgba(4, 3);
  const sch = rasterToKiCadSch(rgba, 4, 3, { title: 'logo.jpg' });
  assert.match(sch, /EESchema Schematic File Version 4/);
  assert.match(sch, /Wire Notes Line/);
  assert.match(sch, /\$EndSCHEMATC/);
});

test('parseTextToRows and normalizeRowsToBom produce valid BOM CSV', () => {
  const csv = `Ref,Part Number,Description,Qty,Footprint\nR1,RES-10K,Resistor 10k,4,0603\nC1,CAP-100N,Capacitor 100nF,2,0603`;
  const rows = parseTextToRows(csv);
  assert.equal(rows.length, 3);
  const bom = normalizeRowsToBom(rows);
  assert.equal(bom.length, 2);
  assert.equal(bom[0].reference, 'R1');
  assert.equal(bom[0].quantity, '4');
  const out = bomRowsToFileContent(bom, 'parts.txt');
  assert.ok(out.startsWith('\uFEFF'));
  assert.match(out, /RES-10K/);
});

test('parseHtmlToRows parses table cells safely', () => {
  const html = `<html><script>alert(1)</script><table><tr><th>Item</th><th>Desc</th></tr><tr><td>R1</td><td>10k &amp; 1%</td></tr></table></html>`;
  const rows = parseHtmlToRows(html);
  assert.deepEqual(rows, [
    ['Item', 'Desc'],
    ['R1', '10k & 1%'],
  ]);
});

test('parseXmlToRows extracts attributes and child tags', () => {
  const xml = `<bom><part ref="U1" qty="1"><name>ESP32</name></part><part ref="R2" qty="5"><name>1k</name></part></bom>`;
  const rows = parseXmlToRows(xml);
  assert.equal(rows.length, 3);
  assert.equal(rows[1].includes('ESP32'), true);
});

test('extractTextFromDocxXml reads table rows from Word XML', () => {
  const xml = `<w:document><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Ref</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Desc</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>Q1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>MOSFET</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`;
  const rows = extractTextFromDocxXml(xml);
  assert.deepEqual(rows, [
    ['Ref', 'Desc'],
    ['Q1', 'MOSFET'],
  ]);
});

test('rowsToSvgDocument escapes XML entities cleanly', () => {
  const svg = rowsToSvgDocument([['Name', 'Desc'], ['<bad>', 'A & B']], 'Doc <1>');
  assert.match(svg, /&lt;bad&gt;/);
  assert.match(svg, /A &amp; B/);
  assert.doesNotMatch(svg, /<bad>/);
});

test('parsePeHeader decodes valid x64 PE header and rejects non-PE buffers', () => {
  assert.equal(parsePeHeader(Buffer.from('hello')).isValidPe, false);

  const buf = Buffer.alloc(256);
  buf[0] = 0x4d; // M
  buf[1] = 0x5a; // Z
  buf.writeUInt32LE(0x80, 0x3c); // PE offset
  buf.write('PE\0\0', 0x80, 'ascii');
  buf.writeUInt16LE(0x8664, 0x84); // AMD64
  buf.writeUInt16LE(5, 0x86); // sections
  buf.writeUInt32LE(0x1234, 0x80 + 24 + 16); // entry RVA
  buf.writeUInt16LE(2, 0x80 + 24 + 68); // GUI subsystem

  const info = parsePeHeader(buf);
  assert.equal(info.isValidPe, true);
  assert.equal(info.architecture, 'x64 (AMD64)');
  assert.equal(info.subsystem, 'Windows GUI');
  assert.equal(info.sections, 5);
});

test('escapeXml encodes special XML characters', () => {
  assert.equal(escapeXml(`<a b="1">'&'</a>`), '&lt;a b=&quot;1&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;');
});
