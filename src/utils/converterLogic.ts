import type {
  AppSourceFormat,
  AppTargetFormat,
  BomRow,
  PeHeaderInfo,
} from '../types/converter';

export const UNIVERSAL_OUTPUT_FORMATS = ['bin', 'msi', 'luac', 'bat', 'cmd', 'ps1'] as const;

export const APP_CONVERSION_MAP: Record<AppSourceFormat, AppTargetFormat[]> = {
  zip: ['exe', 'html5', 'apk', 'deb', 'tar', 'tgz', ...UNIVERSAL_OUTPUT_FORMATS],
  apk: ['exe', ...UNIVERSAL_OUTPUT_FORMATS],
  exe: ['apk', ...UNIVERSAL_OUTPUT_FORMATS],
};

export const IMAGE_INPUT_EXTS = ['jpg', 'jpeg', 'bmp', 'webm', 'avif'] as const;
export const IMAGE_OUTPUT_FORMATS = ['sch', 'svg', 'gerber'] as const;

export const FILE_INPUT_EXTS = ['txt', 'docx', 'html', 'htm', 'xls', 'xlsx', 'xml'] as const;
export const FILE_OUTPUT_FORMATS = ['bom', 'svg', ...UNIVERSAL_OUTPUT_FORMATS] as const;

export const DISK_INPUT_EXTS = ['iso', 'img', 'nrg'] as const;
export const DISK_OUTPUT_FORMATS = ['vhdx'] as const;

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function sanitizeBaseName(filename: string, fallback = 'output'): string {
  const withoutExt = filename.replace(/\.[^.]+$/, '');
  const cleaned = withoutExt
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 64);
  return cleaned || fallback;
}

export function detectExtLower(filename: string): string {
  const idx = filename.lastIndexOf('.');
  if (idx === -1) return '';
  return filename.slice(idx + 1).trim().toLowerCase();
}

export function getRgbLuminance(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

export interface RasterToVectorOptions {
  threshold?: number; // 0..255
  invert?: boolean;
  colorMode?: 'mono' | 'color';
  maxWidthMm?: number; // used for Gerber physical width
  title?: string;
}

/**
 * Generates a crisp, run-length-merged vector SVG from raw RGBA pixels.
 * Merging adjacent matching pixels horizontally keeps SVG file sizes compact
 * and genuinely vector-scalable.
 */
export function rasterToSvg(
  rgba: Uint8Array,
  width: number,
  height: number,
  opts: RasterToVectorOptions = {}
): string {
  const threshold = opts.threshold ?? 140;
  const invert = Boolean(opts.invert);
  const colorMode = opts.colorMode ?? 'mono';
  const title = escapeXml(opts.title || 'Converted Vector');

  const rects: string[] = [];

  if (colorMode === 'mono') {
    for (let y = 0; y < height; y += 1) {
      let runStart = -1;
      for (let x = 0; x <= width; x += 1) {
        let active = false;
        if (x < width) {
          const idx = (y * width + x) * 4;
          const a = rgba[idx + 3] ?? 255;
          if (a >= 32) {
            const lum = getRgbLuminance(rgba[idx], rgba[idx + 1], rgba[idx + 2]);
            active = invert ? lum >= threshold : lum < threshold;
          }
        }

        if (active && runStart === -1) {
          runStart = x;
        } else if (!active && runStart !== -1) {
          rects.push(`<rect x="${runStart}" y="${y}" width="${x - runStart}" height="1"/>`);
          runStart = -1;
        }
      }
    }

    return [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" shape-rendering="crispEdges">`,
      `  <title>${title}</title>`,
      `  <desc>Dijana oleh RepoToExe Builder · RazifApps™@Nasadef®</desc>`,
      `  <rect width="${width}" height="${height}" fill="${invert ? '#0F172A' : '#FFFFFF'}"/>`,
      `  <g fill="${invert ? '#E2E8F0' : '#0F172A'}">`,
      `    ${rects.join('\n    ')}`,
      `  </g>`,
      `</svg>`,
    ].join('\n');
  }

  // Quantized color mode (5-bit/channel step 32 to merge runs cleanly)
  const quant = (v: number) => Math.min(255, Math.round(v / 32) * 32);
  const toHex = (r: number, g: number, b: number) =>
    `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b
      .toString(16)
      .padStart(2, '0')}`;

  for (let y = 0; y < height; y += 1) {
    let runColor = '';
    let runStart = -1;
    for (let x = 0; x <= width; x += 1) {
      let color = '';
      if (x < width) {
        const idx = (y * width + x) * 4;
        const a = rgba[idx + 3] ?? 255;
        if (a >= 32) {
          color = toHex(quant(rgba[idx]), quant(rgba[idx + 1]), quant(rgba[idx + 2]));
        }
      }
      if (color !== runColor) {
        if (runColor && runStart !== -1) {
          rects.push(
            `<rect x="${runStart}" y="${y}" width="${x - runStart}" height="1" fill="${runColor}"/>`
          );
        }
        runColor = color;
        runStart = x;
      }
    }
  }

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" shape-rendering="crispEdges">`,
    `  <title>${title}</title>`,
    `  <desc>Dijana oleh RepoToExe Builder · RazifApps™@Nasadef®</desc>`,
    `  ${rects.join('\n  ')}`,
    `</svg>`,
  ].join('\n');
}

function fmtGerberCoord(mm: number): string {
  // Format 4.6 (mm * 1_000_000)
  return Math.round(mm * 1_000_000).toString();
}

/**
 * Generates a real RS-274X Gerber file (.gerber / .gbr) from thresholded RGBA pixels.
 * Uses horizontal scanline draw strokes (D02 move / D01 expose) in millimeter coordinates.
 */
export function rasterToGerber(
  rgba: Uint8Array,
  width: number,
  height: number,
  opts: RasterToVectorOptions = {}
): string {
  const threshold = opts.threshold ?? 140;
  const invert = Boolean(opts.invert);
  const widthMm = Math.max(10, Math.min(300, opts.maxWidthMm ?? 100));
  const pixelSizeMm = widthMm / Math.max(1, width);
  const heightMm = pixelSizeMm * height;
  const apertureMm = Math.max(0.05, pixelSizeMm * 1.05);

  const lines: string[] = [
    `G04 Generated by RepoToExe Builder (RazifApps™@Nasadef®)*`,
    `G04 Source: ${String(opts.title || 'image').replace(/\*/g, '')}*`,
    `G04 Dimensions: ${widthMm.toFixed(2)}mm x ${heightMm.toFixed(2)}mm (${width}x${height} px)*`,
    `%FSLAX46Y46*%`,
    `%MOMM*%`,
    `%LPD*%`,
    `%ADD10C,${apertureMm.toFixed(4)}*%`,
    `G01*`,
    `D10*`,
  ];

  // Outline rectangle on D10
  const maxX = fmtGerberCoord(widthMm);
  const maxY = fmtGerberCoord(heightMm);
  lines.push(`X0Y0D02*`);
  lines.push(`X${maxX}Y0D01*`);
  lines.push(`X${maxX}Y${maxY}D01*`);
  lines.push(`X0Y${maxY}D01*`);
  lines.push(`X0Y0D01*`);

  for (let y = 0; y < height; y += 1) {
    // Flip Y axis for Gerber bottom-left origin
    const yMm = (height - 1 - y) * pixelSizeMm;
    const yCoord = fmtGerberCoord(yMm);
    let runStart = -1;

    for (let x = 0; x <= width; x += 1) {
      let active = false;
      if (x < width) {
        const idx = (y * width + x) * 4;
        const a = rgba[idx + 3] ?? 255;
        if (a >= 32) {
          const lum = getRgbLuminance(rgba[idx], rgba[idx + 1], rgba[idx + 2]);
          active = invert ? lum >= threshold : lum < threshold;
        }
      }
      if (active && runStart === -1) {
        runStart = x;
      } else if (!active && runStart !== -1) {
        const x1 = fmtGerberCoord(runStart * pixelSizeMm);
        const x2 = fmtGerberCoord((x - 1) * pixelSizeMm);
        lines.push(`X${x1}Y${yCoord}D02*`);
        lines.push(`X${x2}Y${yCoord}D01*`);
        runStart = -1;
      }
    }
  }

  lines.push(`M02*`);
  return lines.join('\n') + '\n';
}

/**
 * Generates a real KiCad EESchema v4 schematic (.sch) containing traced edge/outline
 * Wire Notes Line primitives placed on an A4 schematic sheet.
 */
export function rasterToKiCadSch(
  rgba: Uint8Array,
  width: number,
  height: number,
  opts: RasterToVectorOptions = {}
): string {
  const threshold = opts.threshold ?? 140;
  const invert = Boolean(opts.invert);
  const title = String(opts.title || 'Converted Schematic').replace(/"/g, "'");
  const dateStr = new Date().toISOString().slice(0, 10);

  // Target A4 sheet safe inner drawable area (in mils)
  const originX = 1200;
  const originY = 1200;
  const maxDrawW = 9000;
  const maxDrawH = 5600;
  const step = Math.max(
    10,
    Math.floor(Math.min(maxDrawW / Math.max(1, width), maxDrawH / Math.max(1, height)))
  );

  const lines: string[] = [
    `EESchema Schematic File Version 4`,
    `EELAYER 30 0`,
    `EELAYER END`,
    `$Descr A4 11693 8268`,
    `encoding utf-8`,
    `Sheet 1 1`,
    `Title "${title}"`,
    `Date "${dateStr}"`,
    `Rev "1.0"`,
    `Comp "RazifApps™@Nasadef®"`,
    `Comment1 "Dijana daripada imej oleh RepoToExe Builder"`,
    `Comment2 "Resolusi sampel: ${width}x${height} px"`,
    `Comment3 ""`,
    `Comment4 ""`,
    `$EndDescr`,
  ];

  // Outer frame notes lines
  const frameX2 = originX + width * step;
  const frameY2 = originY + height * step;
  lines.push(
    `Wire Notes Line`,
    `\t${originX} ${originY} ${frameX2} ${originY}`,
    `Wire Notes Line`,
    `\t${frameX2} ${originY} ${frameX2} ${frameY2}`,
    `Wire Notes Line`,
    `\t${frameX2} ${frameY2} ${originX} ${frameY2}`,
    `Wire Notes Line`,
    `\t${originX} ${frameY2} ${originX} ${originY}`
  );

  let segmentCount = 0;
  const maxSegments = 4500;

  for (let y = 0; y < height && segmentCount < maxSegments; y += 1) {
    let runStart = -1;
    const sy = originY + y * step;
    for (let x = 0; x <= width; x += 1) {
      let active = false;
      if (x < width) {
        const idx = (y * width + x) * 4;
        const a = rgba[idx + 3] ?? 255;
        if (a >= 32) {
          const lum = getRgbLuminance(rgba[idx], rgba[idx + 1], rgba[idx + 2]);
          active = invert ? lum >= threshold : lum < threshold;
        }
      }
      if (active && runStart === -1) {
        runStart = x;
      } else if (!active && runStart !== -1) {
        const sx1 = originX + runStart * step;
        const sx2 = originX + x * step;
        lines.push(`Wire Notes Line`, `\t${sx1} ${sy} ${sx2} ${sy}`);
        segmentCount += 1;
        runStart = -1;
        if (segmentCount >= maxSegments) break;
      }
    }
  }

  lines.push(
    `Text Notes ${originX} ${frameY2 + 250} 0 80 ~ 0`,
    `RepoToExe Builder Vector Trace (${segmentCount} segmen) - RazifApps™@Nasadef®`,
    `$EndSCHEMATC`
  );

  return lines.join('\n') + '\n';
}

// --- File Parsers (TXT, HTML, XML, DOCX XML -> structured rows) ---

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseTextToRows(text: string): string[][] {
  const lines = text
    .replace(/^\uFEFF/, '')
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return [];

  const sample = lines.slice(0, Math.min(5, lines.length)).join('\n');
  const commaCount = (sample.match(/,/g) || []).length;
  const tabCount = (sample.match(/\t/g) || []).length;
  const semiCount = (sample.match(/;/g) || []).length;

  let delimiter = '';
  if (tabCount >= commaCount && tabCount >= semiCount && tabCount > 0) delimiter = '\t';
  else if (semiCount > commaCount && semiCount > 0) delimiter = ';';
  else if (commaCount > 0) delimiter = ',';

  if (delimiter) {
    return lines.map((l) => splitDelimitedLine(l, delimiter));
  }

  return lines.map((line, idx) => {
    const kv = line.split(/[:=]/);
    if (kv.length >= 2 && kv[0].trim().length <= 40) {
      return [String(idx + 1), kv[0].trim(), kv.slice(1).join(':').trim(), '1'];
    }
    return [String(idx + 1), line, '1'];
  });
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n) || 32));
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseHtmlToRows(html: string): string[][] {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');

  const rows: string[][] = [];
  const trMatches = cleaned.match(/<tr[\s\S]*?<\/tr>/gi);
  if (trMatches && trMatches.length > 0) {
    for (const tr of trMatches) {
      const cells = tr.match(/<(th|td)[\s\S]*?<\/(th|td)>/gi) || [];
      const row = cells.map((cell) => stripTags(cell));
      if (row.some(Boolean)) rows.push(row);
    }
    if (rows.length > 0) return rows;
  }

  const liMatches = cleaned.match(/<li[\s\S]*?<\/li>/gi);
  if (liMatches && liMatches.length > 0) {
    for (let i = 0; i < liMatches.length; i += 1) {
      const text = stripTags(liMatches[i]);
      if (text) rows.push([String(i + 1), text, '1']);
    }
    if (rows.length > 0) return rows;
  }

  return parseTextToRows(
    cleaned
      .replace(/<\/(p|div|h[1-6]|br|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .split('\n')
      .map((l) => decodeHtmlEntities(l).replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
  );
}

export function parseXmlToRows(xml: string): string[][] {
  const rows: string[][] = [];
  // Match common repeated BOM/data item nodes first
  const itemPattern = /<(item|part|component|row|record|entry|product|element)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  const collected: Array<Record<string, string>> = [];
  const headersSet = new Set<string>();

  while ((match = itemPattern.exec(xml)) !== null) {
    const attrs = match[2] || '';
    const inner = match[3] || '';
    const obj: Record<string, string> = {};

    const attrPattern = /([a-zA-Z_][\w:-]*)\s*=\s*["']([^"']*)["']/g;
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrPattern.exec(attrs)) !== null) {
      const k = attrMatch[1].trim();
      obj[k] = decodeHtmlEntities(attrMatch[2].trim());
      headersSet.add(k);
    }

    const childPattern = /<([a-zA-Z_][\w:-]*)(?:\s[^>]*)?>([^<]*)<\/\1>/g;
    let childMatch: RegExpExecArray | null;
    while ((childMatch = childPattern.exec(inner)) !== null) {
      const k = childMatch[1].trim();
      const v = decodeHtmlEntities(childMatch[2].trim());
      if (v) {
        obj[k] = v;
        headersSet.add(k);
      }
    }

    if (Object.keys(obj).length > 0) {
      collected.push(obj);
    }
  }

  if (collected.length > 0) {
    const headers = [...headersSet];
    rows.push(headers);
    for (const obj of collected) {
      rows.push(headers.map((h) => obj[h] || ''));
    }
    return rows;
  }

  // Fallback: extract leaf tags
  const leafPattern = /<([a-zA-Z_][\w:-]*)(?:\s[^>]*)?>([^<]+)<\/\1>/g;
  let leaf: RegExpExecArray | null;
  let idx = 1;
  while ((leaf = leafPattern.exec(xml)) !== null) {
    const val = decodeHtmlEntities(leaf[2].trim());
    if (val) {
      rows.push([String(idx), leaf[1].trim(), val, '1']);
      idx += 1;
    }
  }
  return rows;
}

export function extractTextFromDocxXml(documentXml: string): string[][] {
  const rows: string[][] = [];
  const tableRows = documentXml.match(/<w:tr[\s\S]*?<\/w:tr>/gi);
  if (tableRows && tableRows.length > 0) {
    for (const tr of tableRows) {
      const cells = tr.match(/<w:tc[\s\S]*?<\/w:tc>/gi) || [];
      const row = cells.map((tc) => {
        const texts = [...tc.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/gi)].map((m) =>
          decodeHtmlEntities(m[1])
        );
        return texts.join('').replace(/\s+/g, ' ').trim();
      });
      if (row.some(Boolean)) rows.push(row);
    }
  }

  if (rows.length > 0) return rows;

  const paragraphs = documentXml.match(/<w:p[\s\S]*?<\/w:p>/gi) || [];
  const lines: string[] = [];
  for (const p of paragraphs) {
    const texts = [...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/gi)].map((m) =>
      decodeHtmlEntities(m[1])
    );
    const joined = texts.join('').replace(/\s+/g, ' ').trim();
    if (joined) lines.push(joined);
  }
  return parseTextToRows(lines.join('\n'));
}

function csvCell(val: string): string {
  const text = String(val ?? '');
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function normalizeHeaderKey(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function normalizeRowsToBom(rawRows: string[][]): BomRow[] {
  const cleaned = rawRows.filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
  if (cleaned.length === 0) return [];

  const firstRowLower = cleaned[0].map(normalizeHeaderKey);
  const knownTokens = new Set([
    'item',
    'no',
    'ref',
    'reference',
    'designator',
    'part',
    'partnumber',
    'pn',
    'sku',
    'desc',
    'description',
    'name',
    'itemname',
    'qty',
    'quantity',
    'count',
    'value',
    'footprint',
    'package',
    'manufacturer',
    'mfr',
    'brand',
    'notes',
    'note',
  ]);

  const hasHeader =
    cleaned.length > 1 && firstRowLower.some((cell) => knownTokens.has(cell));

  const headers = hasHeader ? firstRowLower : [];
  const dataRows = hasHeader ? cleaned.slice(1) : cleaned;

  const pickByKeys = (row: string[], keys: string[]): string => {
    for (const k of keys) {
      const idx = headers.findIndex((h) => h.includes(k));
      if (idx >= 0 && row[idx]) return String(row[idx]).trim();
    }
    return '';
  };

  return dataRows.slice(0, 500).map((row, i) => {
    if (hasHeader) {
      return {
        item: i + 1,
        reference: pickByKeys(row, ['designator', 'reference', 'ref']) || `REF${i + 1}`,
        partNumber: pickByKeys(row, ['partnumber', 'partno', 'mpn', 'sku', 'pn', 'part']) || `PN-${i + 1}`,
        description:
          pickByKeys(row, ['description', 'desc', 'name', 'title']) ||
          row.filter(Boolean).join(' · ') ||
          '-',
        quantity: pickByKeys(row, ['quantity', 'qty', 'count', 'bil']) || '1',
        value: pickByKeys(row, ['value', 'val', 'spec']),
        footprint: pickByKeys(row, ['footprint', 'package', 'pkg']),
        manufacturer: pickByKeys(row, ['manufacturer', 'mfr', 'brand', 'vendor']),
        notes: pickByKeys(row, ['notes', 'note', 'remark', 'comment']),
      };
    }

    return {
      item: i + 1,
      reference: `REF${i + 1}`,
      partNumber: row[0] && row[0].length <= 28 ? row[0] : `PN-${i + 1}`,
      description: row[1] || row[0] || '-',
      quantity: row[2] && /^\d+(\.\d+)?$/.test(row[2].trim()) ? row[2].trim() : '1',
      value: row[3] || '',
      footprint: row[4] || '',
      manufacturer: row[5] || '',
      notes: '',
    };
  });
}

export function bomRowsToFileContent(bomRows: BomRow[], sourceName: string): string {
  const header = [
    'Item',
    'Reference',
    'Part_Number',
    'Description',
    'Quantity',
    'Value',
    'Footprint',
    'Manufacturer',
    'Notes',
  ];
  const lines = [
    `# BOM Dijana oleh RepoToExe Builder (RazifApps™@Nasadef®)`,
    `# Sumber: ${sourceName}`,
    `# Tarikh: ${new Date().toISOString()}`,
    header.join(','),
    ...bomRows.map((r) =>
      [
        r.item,
        r.reference,
        r.partNumber,
        r.description,
        r.quantity,
        r.value,
        r.footprint,
        r.manufacturer,
        r.notes,
      ]
        .map((v) => csvCell(String(v)))
        .join(',')
    ),
  ];
  // UTF-8 BOM prefix for Excel/EDA compatibility
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export function rowsToSvgDocument(
  rawRows: string[][],
  title: string,
  darkTheme = true
): string {
  const rows = rawRows.slice(0, 60);
  const colCount = Math.max(1, Math.min(8, ...rows.map((r) => r.length)));
  const colWidths = Array.from({ length: colCount }, () => 180);
  if (colCount === 1) colWidths[0] = 760;
  else if (colCount === 2) {
    colWidths[0] = 240;
    colWidths[1] = 560;
  } else if (colCount === 3) {
    colWidths[0] = 120;
    colWidths[1] = 520;
    colWidths[2] = 180;
  }

  const paddingX = 32;
  const paddingY = 32;
  const headerBandH = 68;
  const rowH = 30;
  const tableWidth = colWidths.reduce((a, b) => a + b, 0);
  const svgW = tableWidth + paddingX * 2;
  const svgH = paddingY * 2 + headerBandH + Math.max(1, rows.length) * rowH + 36;

  const bg = darkTheme ? '#0B1120' : '#F8FAFC';
  const cardBg = darkTheme ? '#0F172A' : '#FFFFFF';
  const border = darkTheme ? '#1E293B' : '#CBD5E1';
  const rowAlt = darkTheme ? '#111827' : '#F1F5F9';
  const textPrimary = darkTheme ? '#F1F5F9' : '#0F172A';
  const textMuted = darkTheme ? '#94A3B8' : '#475569';
  const accent = '#3B82F6';

  const body: string[] = [];
  let y = paddingY + headerBandH;

  rows.forEach((row, rIdx) => {
    const fill = rIdx === 0 ? (darkTheme ? '#1E293B' : '#E2E8F0') : rIdx % 2 === 1 ? rowAlt : cardBg;
    body.push(
      `<rect x="${paddingX}" y="${y}" width="${tableWidth}" height="${rowH}" fill="${fill}" stroke="${border}" stroke-width="0.75"/>`
    );

    let x = paddingX;
    for (let c = 0; c < colCount; c += 1) {
      const val = String(row[c] ?? '').slice(0, 44);
      if (c > 0) {
        body.push(
          `<line x1="${x}" y1="${y}" x2="${x}" y2="${y + rowH}" stroke="${border}" stroke-width="0.75"/>`
        );
      }
      body.push(
        `<text x="${x + 10}" y="${y + 19}" font-family="ui-monospace, SFMono-Regular, monospace" font-size="11" font-weight="${
          rIdx === 0 ? '600' : '400'
        }" fill="${rIdx === 0 ? textPrimary : textMuted}">${escapeXml(val)}</text>`
      );
      x += colWidths[c];
    }
    y += rowH;
  });

  if (rows.length === 0) {
    body.push(
      `<rect x="${paddingX}" y="${y}" width="${tableWidth}" height="${rowH}" fill="${cardBg}" stroke="${border}"/>`,
      `<text x="${paddingX + 12}" y="${y + 19}" font-family="sans-serif" font-size="12" fill="${textMuted}">Tiada baris data ditemui.</text>`
    );
  }

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}">`,
    `  <rect width="${svgW}" height="${svgH}" fill="${bg}"/>`,
    `  <rect x="${paddingX - 1}" y="${paddingY - 1}" width="${tableWidth + 2}" height="${
      svgH - paddingY * 2 - 20
    }" rx="8" fill="${cardBg}" stroke="${border}"/>`,
    `  <rect x="${paddingX}" y="${paddingY}" width="${tableWidth}" height="4" fill="${accent}"/>`,
    `  <text x="${paddingX + 16}" y="${paddingY + 30}" font-family="sans-serif" font-size="16" font-weight="700" fill="${textPrimary}">${escapeXml(
      title
    )}</text>`,
    `  <text x="${paddingX + 16}" y="${paddingY + 50}" font-family="sans-serif" font-size="11" fill="${textMuted}">${rows.length} baris dipaparkan · Dijana oleh RepoToExe Builder</text>`,
    `  ${body.join('\n  ')}`,
    `  <text x="${paddingX}" y="${svgH - 14}" font-family="sans-serif" font-size="10" fill="${textMuted}">RazifApps™@Nasadef®</text>`,
    `</svg>`,
  ].join('\n');
}

/**
 * Parses a Windows PE/MZ executable header genuinely without executing the binary.
 */
export function parsePeHeader(buffer: Buffer): PeHeaderInfo {
  if (!buffer || buffer.length < 64) {
    return {
      isValidPe: false,
      architecture: 'Tidak diketahui',
      subsystem: 'Tidak diketahui',
      sections: 0,
      compiledAt: null,
      entryPointRva: null,
    };
  }

  // Check DOS magic "MZ"
  if (buffer[0] !== 0x4d || buffer[1] !== 0x5a) {
    return {
      isValidPe: false,
      architecture: 'Bukan MZ/PE',
      subsystem: 'Tidak diketahui',
      sections: 0,
      compiledAt: null,
      entryPointRva: null,
    };
  }

  const peOffset = buffer.readUInt32LE(0x3c);
  if (peOffset + 24 >= buffer.length) {
    return {
      isValidPe: false,
      architecture: 'DOS 16-bit / tidak lengkap',
      subsystem: 'Tidak diketahui',
      sections: 0,
      compiledAt: null,
      entryPointRva: null,
    };
  }

  const sig = buffer.subarray(peOffset, peOffset + 4).toString('ascii');
  if (sig !== 'PE\0\0') {
    return {
      isValidPe: false,
      architecture: 'Tiada tandatangan PE',
      subsystem: 'Tidak diketahui',
      sections: 0,
      compiledAt: null,
      entryPointRva: null,
    };
  }

  const machine = buffer.readUInt16LE(peOffset + 4);
  const sections = buffer.readUInt16LE(peOffset + 6);
  const timestampSec = buffer.readUInt32LE(peOffset + 8);
  const optHeaderOffset = peOffset + 24;

  let architecture = `0x${machine.toString(16)}`;
  if (machine === 0x014c) architecture = 'x86 (32-bit)';
  else if (machine === 0x8664) architecture = 'x64 (AMD64)';
  else if (machine === 0xaa64) architecture = 'ARM64';

  let subsystem = 'Tidak diketahui';
  let entryPointRva: string | null = null;
  if (optHeaderOffset + 70 <= buffer.length) {
    const rva = buffer.readUInt32LE(optHeaderOffset + 16);
    entryPointRva = `0x${rva.toString(16).toUpperCase()}`;
    const subsysCode = buffer.readUInt16LE(optHeaderOffset + 68);
    if (subsysCode === 2) subsystem = 'Windows GUI';
    else if (subsysCode === 3) subsystem = 'Windows Console (CUI)';
    else subsystem = `Kod ${subsysCode}`;
  }

  const compiledAt =
    timestampSec > 0 ? new Date(timestampSec * 1000).toISOString() : null;

  return {
    isValidPe: true,
    architecture,
    subsystem,
    sections,
    compiledAt,
    entryPointRva,
  };
}
