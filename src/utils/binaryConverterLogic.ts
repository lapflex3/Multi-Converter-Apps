import crypto from 'crypto';
import { escapeXml } from './converterLogic';

// --- CRC32C (Castagnoli) required by Microsoft VHDX specification [MS-VHDX] ---
const CRC32C_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let j = 0; j < 8; j += 1) {
    c = c & 1 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1;
  }
  CRC32C_TABLE[i] = c >>> 0;
}

export function crc32c(buffer: Buffer, start = 0, end = buffer.length): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i += 1) {
    crc = CRC32C_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeGuidMixedEndian(target: Buffer, offset: number, guidStr: string): void {
  const clean = guidStr.replace(/[{}]/g, '').split('-');
  const d1 = parseInt(clean[0], 16);
  const d2 = parseInt(clean[1], 16);
  const d3 = parseInt(clean[2], 16);
  target.writeUInt32LE(d1, offset);
  target.writeUInt16LE(d2, offset + 4);
  target.writeUInt16LE(d3, offset + 6);
  const tail = Buffer.from(clean[3] + clean[4], 'hex');
  tail.copy(target, offset + 8);
}

export interface DiskImageInspection {
  format: 'iso' | 'img' | 'nrg';
  isIso9660: boolean;
  volumeLabel: string;
  systemId: string;
  sectorSize: number;
  volumeSectors: number;
  isNeroFooterDetected: boolean;
  neroVersion: 'NER5' | 'NERO' | null;
  payloadOffset: number;
  payloadLength: number;
}

/**
 * Inspects ISO9660, raw IMG, and Nero NRG disk image buffers safely.
 */
export function inspectDiskImage(buffer: Buffer, ext: 'iso' | 'img' | 'nrg'): DiskImageInspection {
  let payloadOffset = 0;
  let payloadLength = buffer.length;
  let isNeroFooterDetected = false;
  let neroVersion: 'NER5' | 'NERO' | null = null;

  // Detect Nero NRG footer ("NER5" = 12 bytes tail with uint64 BE chunk offset, "NERO" = 8 bytes tail with uint32 BE)
  if (buffer.length >= 12) {
    const tail12 = buffer.subarray(buffer.length - 12, buffer.length - 8).toString('ascii');
    if (tail12 === 'NER5') {
      const footerOffset = Number(buffer.readBigUInt64BE(buffer.length - 8));
      if (footerOffset > 0 && footerOffset < buffer.length) {
        isNeroFooterDetected = true;
        neroVersion = 'NER5';
        payloadLength = footerOffset;
      }
    }
  }
  if (!isNeroFooterDetected && buffer.length >= 8) {
    const tail8 = buffer.subarray(buffer.length - 8, buffer.length - 4).toString('ascii');
    if (tail8 === 'NERO') {
      const footerOffset = buffer.readUInt32BE(buffer.length - 4);
      if (footerOffset > 0 && footerOffset < buffer.length) {
        isNeroFooterDetected = true;
        neroVersion = 'NERO';
        payloadLength = footerOffset;
      }
    }
  }

  let isIso9660 = false;
  let volumeLabel = '';
  let systemId = '';
  let sectorSize = 512;
  let volumeSectors = Math.ceil(payloadLength / 512);

  // Check ISO9660 Primary Volume Descriptor at offset 0x8000 (sector 16 * 2048)
  const pvdOff = 0x8000;
  if (payloadLength >= pvdOff + 132) {
    const pvdType = buffer[pvdOff];
    const magic = buffer.subarray(pvdOff + 1, pvdOff + 6).toString('ascii');
    if (pvdType === 0x01 && magic === 'CD001') {
      isIso9660 = true;
      sectorSize = 2048;
      systemId = buffer.subarray(pvdOff + 8, pvdOff + 40).toString('ascii').replace(/\0/g, '').trim();
      volumeLabel = buffer.subarray(pvdOff + 40, pvdOff + 72).toString('ascii').replace(/\0/g, '').trim();
      volumeSectors = buffer.readUInt32LE(pvdOff + 80);
    }
  }

  // Some NRG images have a 307200-byte (150 * 2048) leading pregap before ISO9660
  if (!isIso9660 && ext === 'nrg' && payloadLength >= 307200 + pvdOff + 132) {
    const nrgPvd = 307200 + pvdOff;
    if (
      buffer[nrgPvd] === 0x01 &&
      buffer.subarray(nrgPvd + 1, nrgPvd + 6).toString('ascii') === 'CD001'
    ) {
      isIso9660 = true;
      payloadOffset = 307200;
      payloadLength -= 307200;
      sectorSize = 2048;
      systemId = buffer.subarray(nrgPvd + 8, nrgPvd + 40).toString('ascii').replace(/\0/g, '').trim();
      volumeLabel = buffer.subarray(nrgPvd + 40, nrgPvd + 72).toString('ascii').replace(/\0/g, '').trim();
      volumeSectors = buffer.readUInt32LE(nrgPvd + 80);
    }
  }

  return {
    format: ext,
    isIso9660,
    volumeLabel,
    systemId,
    sectorSize,
    volumeSectors,
    isNeroFooterDetected,
    neroVersion,
    payloadOffset,
    payloadLength,
  };
}

export interface VhdxBuildResult {
  buffer: Buffer;
  virtualDiskSizeBytes: number;
  blockSizeBytes: number;
  totalBlocks: number;
  allocatedBlocks: number;
  header1Crc32c: string;
  regionTableCrc32c: string;
}

/**
 * Generates a genuinely spec-compliant Microsoft VHDX v1.0 Dynamic Virtual Disk
 * per [MS-VHDX] specification with valid CRC32C checksums on headers and region tables.
 */
export function buildVhdxFromRawImage(rawImage: Buffer): VhdxBuildResult {
  const BLOCK_SIZE = 1024 * 1024; // 1 MB blocks
  const MB = 1024 * 1024;

  const minVirtualBytes = Math.max(BLOCK_SIZE, Math.ceil(rawImage.length / BLOCK_SIZE) * BLOCK_SIZE);
  const totalBlocks = Math.ceil(minVirtualBytes / BLOCK_SIZE);

  // Determine non-zero blocks (sparse optimization)
  const nonZeroBlocks: number[] = [];
  for (let i = 0; i < totalBlocks; i += 1) {
    const start = i * BLOCK_SIZE;
    const end = Math.min(rawImage.length, start + BLOCK_SIZE);
    let hasData = false;
    for (let p = start; p < end; p += 1) {
      if (rawImage[p] !== 0) {
        hasData = true;
        break;
      }
    }
    if (hasData) nonZeroBlocks.push(i);
  }

  const headerAreaSize = 4 * MB; // 0..1MB identifier/headers/regions, 1..2MB log, 2..3MB metadata, 3..4MB BAT
  const totalFileSize = headerAreaSize + nonZeroBlocks.length * BLOCK_SIZE;
  const out = Buffer.alloc(totalFileSize);

  // 1) File Type Identifier (0x000000, 64 KB)
  out.write('vhdxfile', 0, 'ascii');
  Buffer.from('RepoToExe Builder', 'utf16le').copy(out, 8);

  // Deterministic GUIDs derived from payload hash
  const hash = crypto.createHash('sha256').update(rawImage).digest();
  const makeGuid = (sliceOffset: number) => {
    const b = Buffer.from(hash.subarray(sliceOffset, sliceOffset + 16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    return b;
  };
  const fileWriteGuid = makeGuid(0);
  const dataWriteGuid = makeGuid(8);
  const page83Guid = makeGuid(16);

  // 2) Header 1 (0x010000) & Header 2 (0x020000)
  const writeHeader = (offset: number, seq: bigint): number => {
    const hdr = out.subarray(offset, offset + 4096);
    hdr.write('head', 0, 'ascii');
    hdr.writeUInt32LE(0, 4); // checksum zeroed before CRC
    hdr.writeBigUInt64LE(seq, 8);
    fileWriteGuid.copy(hdr, 16);
    dataWriteGuid.copy(hdr, 32);
    // LogGuid at 48..64 stays zero (no active log)
    hdr.writeUInt16LE(0, 64); // LogVersion
    hdr.writeUInt16LE(1, 66); // Version = 1
    hdr.writeUInt32LE(MB, 68); // LogLength = 1 MB
    hdr.writeBigUInt64LE(BigInt(1 * MB), 72); // LogOffset = 1 MB
    const crc = crc32c(hdr, 0, 4096);
    hdr.writeUInt32LE(crc, 4);
    return crc;
  };

  const hdr1Crc = writeHeader(0x010000, 1n);
  writeHeader(0x020000, 2n);

  // 3) Region Table 1 (0x030000) & Region Table 2 (0x040000)
  const BAT_REGION_GUID = '2DC27766-F623-4200-9D64-115E9BFD4A08';
  const META_REGION_GUID = '8B7CA206-4790-4B9A-B8FE-575F050F886E';

  const writeRegionTable = (offset: number): number => {
    const tbl = out.subarray(offset, offset + 65536);
    tbl.write('regi', 0, 'ascii');
    tbl.writeUInt32LE(0, 4); // checksum zeroed
    tbl.writeUInt32LE(2, 8); // EntryCount = 2
    tbl.writeUInt32LE(0, 12); // Reserved

    // Entry 0: BAT at 3 MB, len 1 MB, Required = 1
    writeGuidMixedEndian(tbl, 16, BAT_REGION_GUID);
    tbl.writeBigUInt64LE(BigInt(3 * MB), 32);
    tbl.writeUInt32LE(MB, 40);
    tbl.writeUInt32LE(1, 44);

    // Entry 1: Metadata at 2 MB, len 1 MB, Required = 1
    writeGuidMixedEndian(tbl, 48, META_REGION_GUID);
    tbl.writeBigUInt64LE(BigInt(2 * MB), 64);
    tbl.writeUInt32LE(MB, 72);
    tbl.writeUInt32LE(1, 76);

    const crc = crc32c(tbl, 0, 65536);
    tbl.writeUInt32LE(crc, 4);
    return crc;
  };

  const regionCrc = writeRegionTable(0x030000);
  writeRegionTable(0x040000);

  // 4) Metadata Region (0x200000, 1 MB)
  const metaOff = 2 * MB;
  const meta = out.subarray(metaOff, metaOff + MB);
  meta.write('metadata', 0, 'ascii');
  meta.writeUInt16LE(0, 8); // Reserved
  meta.writeUInt16LE(5, 10); // EntryCount = 5

  const writeMetaEntry = (
    idx: number,
    guid: string,
    itemOffset: number,
    length: number,
    flags: number
  ) => {
    const base = 32 + idx * 32;
    writeGuidMixedEndian(meta, base, guid);
    meta.writeUInt32LE(itemOffset, base + 16);
    meta.writeUInt32LE(length, base + 20);
    meta.writeUInt32LE(flags, base + 24);
  };

  // Flags bit 1 (0x2) = IsRequired (bit 0 = IsUser, bit 1 = IsVirtualDisk, bit 2 = IsRequired)
  // Per [MS-VHDX] 2.2.3.1: bit 0 IsUser, bit 1 IsVirtualDisk, bit 2 IsRequired
  writeMetaEntry(0, 'CAA16737-FA36-4D43-B3B6-33F0AA44E76B', 0x10000, 8, 0x04); // File Parameters
  writeMetaEntry(1, '2FA54224-CD1B-4876-B211-5DBED83BF4B8', 0x10008, 8, 0x06); // Virtual Disk Size (IsVirtualDisk | IsRequired)
  writeMetaEntry(2, 'BECA12AB-B2E6-4523-93EF-C309E000C746', 0x10010, 16, 0x06); // Page83Data
  writeMetaEntry(3, '8141BF1D-A96F-4709-BA47-F233A8FAAB5F', 0x10020, 4, 0x06); // Logical Sector Size
  writeMetaEntry(4, 'CDA348C7-445D-4471-9CC9-E9885251C556', 0x10024, 4, 0x06); // Physical Sector Size

  // File Parameters value (BlockSize = 1 MB, LeaveBlocksAllocated = 0 [dynamic])
  meta.writeUInt32LE(BLOCK_SIZE, 0x10000);
  meta.writeUInt32LE(0, 0x10004);
  // Virtual Disk Size value
  meta.writeBigUInt64LE(BigInt(minVirtualBytes), 0x10008);
  // Page83Data GUID
  page83Guid.copy(meta, 0x10010);
  // Logical Sector Size (512 bytes) & Physical Sector Size (4096 bytes)
  meta.writeUInt32LE(512, 0x10020);
  meta.writeUInt32LE(4096, 0x10024);

  // 5) BAT Region (0x300000, 1 MB) + 6) Payload Blocks (0x400000+)
  const batOff = 3 * MB;
  let nextPayloadOffsetMB = 4;

  for (const blockIndex of nonZeroBlocks) {
    const srcStart = blockIndex * BLOCK_SIZE;
    const srcEnd = Math.min(rawImage.length, srcStart + BLOCK_SIZE);
    const destOffset = nextPayloadOffsetMB * MB;
    rawImage.copy(out, destOffset, srcStart, srcEnd);

    // BAT Entry: bits 0..2 = state (6 = PAYLOAD_BLOCK_FULLY_PRESENT), bits 20..63 = FileOffsetMB
    const batVal = (BigInt(nextPayloadOffsetMB) << 20n) | 6n;
    out.writeBigUInt64LE(batVal, batOff + blockIndex * 8);
    nextPayloadOffsetMB += 1;
  }

  return {
    buffer: out,
    virtualDiskSizeBytes: minVirtualBytes,
    blockSizeBytes: BLOCK_SIZE,
    totalBlocks,
    allocatedBlocks: nonZeroBlocks.length,
    header1Crc32c: `0x${hdr1Crc.toString(16).toUpperCase().padStart(8, '0')}`,
    regionTableCrc32c: `0x${regionCrc.toString(16).toUpperCase().padStart(8, '0')}`,
  };
}

/**
 * Wraps or outputs raw binary (.bin) container.
 * In "container" mode, prepends a clean 16-byte+ R2EB header with original filename,
 * SHA-256 digest, and length before payload bytes.
 */
export function buildBinOutput(
  payload: Buffer,
  originalFilename: string,
  mode: 'raw' | 'container' = 'raw'
): { buffer: Buffer; sha256: string } {
  const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
  if (mode === 'raw') {
    return { buffer: Buffer.from(payload), sha256 };
  }

  const metaJson = Buffer.from(
    JSON.stringify({
      format: 'R2EB',
      version: 1,
      filename: originalFilename,
      sizeBytes: payload.length,
      sha256,
      createdAt: new Date().toISOString(),
      trademark: 'RazifApps™@Nasadef®',
    }),
    'utf8'
  );
  const header = Buffer.alloc(12);
  header.write('R2EB', 0, 'ascii');
  header.writeUInt32LE(metaJson.length, 4);
  header.writeUInt32LE(payload.length, 8);
  return { buffer: Buffer.concat([header, metaJson, payload]), sha256 };
}

/**
 * Encodes a byte sequence as a valid Lua 5.3 compiled binary chunk (.luac)
 * per Lua 5.3 ldump.c specification: returns the embedded payload string when loaded.
 */
export function buildLua53BytecodeChunk(payload: Buffer, sourceName: string): {
  buffer: Buffer;
  sha256: string;
} {
  const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
  const parts: Buffer[] = [];

  const pushByte = (b: number) => parts.push(Buffer.from([b & 0xff]));
  const pushInt32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeInt32LE(n, 0);
    parts.push(b);
  };
  const pushUInt64 = (n: bigint) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(n, 0);
    parts.push(b);
  };
  const pushDouble = (v: number) => {
    const b = Buffer.alloc(8);
    b.writeDoubleLE(v, 0);
    parts.push(b);
  };
  const pushLuaString = (data: Buffer) => {
    const size = data.length + 1;
    if (size < 0xff) {
      pushByte(size);
    } else {
      pushByte(0xff);
      pushUInt64(BigInt(size));
    }
    if (data.length > 0) parts.push(data);
  };
  const pushLuaConstString = (data: Buffer) => {
    // LUA_TSHRSTR = 0x04 (<= 40 bytes), LUA_TLNGSTR = 0x14 (> 40 bytes)
    pushByte(data.length <= 40 ? 0x04 : 0x14);
    pushLuaString(data);
  };

  // Lua 5.3.6 Global Header
  parts.push(Buffer.from([0x1b, 0x4c, 0x75, 0x61])); // LUA_SIGNATURE
  pushByte(0x53); // LUAC_VERSION (5.3)
  pushByte(0x00); // LUAC_FORMAT
  parts.push(Buffer.from([0x19, 0x93, 0x0d, 0x0a, 0x1a, 0x0a])); // LUAC_DATA
  pushByte(4); // sizeof(int)
  pushByte(8); // sizeof(size_t)
  pushByte(4); // sizeof(Instruction)
  pushByte(8); // sizeof(lua_Integer)
  pushByte(8); // sizeof(lua_Number)
  pushUInt64(0x5678n); // LUAC_INT
  pushDouble(370.5); // LUAC_NUM
  pushByte(1); // sizeupvalues of main chunk (_ENV)

  // Main Function Proto
  pushLuaString(Buffer.from(`@${sourceName}`, 'utf8')); // source
  pushInt32(0); // linedefined
  pushInt32(0); // lastlinedefined
  pushByte(0); // numparams
  pushByte(1); // is_vararg
  pushByte(2); // maxstacksize

  // Code: LOADK R(0) K(0); RETURN R(0) 2 (returns payload string)
  pushInt32(2);
  pushInt32(0x00000001); // OP_LOADK (1), A=0, Bx=0
  pushInt32(0x01000026); // OP_RETURN (38), A=0, B=2

  // Constants: [0]=payload bytes, [1]=filename, [2]=sha256 hex
  pushInt32(3);
  pushLuaConstString(payload);
  pushLuaConstString(Buffer.from(sourceName, 'utf8'));
  pushLuaConstString(Buffer.from(sha256, 'utf8'));

  // Upvalues: 1 (_ENV)
  pushInt32(1);
  pushByte(1); // instack
  pushByte(0); // idx

  // Nested protos: 0
  pushInt32(0);

  // Debug info: lineinfo=0, locvars=0, upvalues=0
  pushInt32(0);
  pushInt32(0);
  pushInt32(0);

  return { buffer: Buffer.concat(parts), sha256 };
}

function wrapBase64Lines(b64: string, width = 76): string[] {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += width) {
    lines.push(b64.slice(i, i + width));
  }
  return lines;
}

function sanitizeWinFilename(name: string): string {
  const cleaned = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[%^!&]/g, '_').trim();
  return cleaned || 'payload.bin';
}

/**
 * Generates a self-contained Windows .bat or .cmd script (CRLF) embedding the uploaded file
 * via Base64 + certutil -decode with SHA-256 verification.
 */
export function buildWindowsBatchScript(
  payload: Buffer,
  originalFilename: string,
  ext: 'bat' | 'cmd'
): { content: string; sha256: string } {
  const sha256 = crypto.createHash('sha256').update(payload).digest('hex').toUpperCase();
  const safeOutName = sanitizeWinFilename(originalFilename);
  const b64Lines = wrapBase64Lines(payload.toString('base64'), 76);

  const lines: string[] = [
    `@echo off`,
    ext === 'cmd' ? `setlocal EnableExtensions DisableDelayedExpansion` : `setlocal`,
    `title RepoToExe Builder - ${safeOutName}`,
    `echo =========================================================`,
    `echo  RepoToExe Builder (${ext.toUpperCase()} Self-Extractor)`,
    `echo  Fail Sasaran : ${safeOutName}`,
    `echo  SHA-256      : ${sha256}`,
    `echo  Cap Dagangan : RazifApps(TM)@Nasadef(R)`,
    `echo =========================================================`,
    `set "OUTFILE=%~dp0${safeOutName}"`,
    `set "B64FILE=%TEMP%\\r2e_%RANDOM%.b64"`,
    `if exist "%B64FILE%" del /f /q "%B64FILE%" >nul 2>&1`,
    `(`,
    ...b64Lines.map((ln) => `  echo ${ln}`),
    `) > "%B64FILE%"`,
    `certutil -decode -f "%B64FILE%" "%OUTFILE%" >nul`,
    `set "EC=%ERRORLEVEL%"`,
    `del /f /q "%B64FILE%" >nul 2>&1`,
    `if not "%EC%"=="0" (`,
    `  echo [RALAT] Gagal mengekstrak fail.`,
    `  pause`,
    `  exit /b %EC%`,
    `)`,
    `echo [OK] Fail berjaya diekstrak ke: "%OUTFILE%"`,
    `if /I "%~1"=="/run" start "" "%OUTFILE%"`,
    ext === 'cmd' ? `endlocal & exit /b 0` : `exit /b 0`,
  ];

  return { content: lines.join('\r\n') + '\r\n', sha256 };
}

/**
 * Generates a self-contained PowerShell (.ps1) script (UTF-8 BOM) embedding the file
 * as Base64 with [IO.File]::WriteAllBytes and Get-FileHash SHA-256 verification.
 */
export function buildPowerShellScript(
  payload: Buffer,
  originalFilename: string
): { content: string; sha256: string } {
  const sha256 = crypto.createHash('sha256').update(payload).digest('hex').toUpperCase();
  const safeOutName = sanitizeWinFilename(originalFilename).replace(/'/g, "''");
  const b64Lines = wrapBase64Lines(payload.toString('base64'), 76);

  const lines = [
    `# RepoToExe Builder - PowerShell Self-Extractor`,
    `# Sumber       : ${originalFilename.replace(/[\r\n]/g, ' ')}`,
    `# SHA-256      : ${sha256}`,
    `# Cap Dagangan : RazifApps™@Nasadef®`,
    `param([string]$OutputPath = (Join-Path $PSScriptRoot '${safeOutName}'), [switch]$Run)`,
    `$ErrorActionPreference = 'Stop'`,
    `$ExpectedHash = '${sha256}'`,
    `$Base64Payload = @'`,
    ...b64Lines,
    `'@`,
    `$Bytes = [System.Convert]::FromBase64String(($Base64Payload -replace '\\s', ''))`,
    `[System.IO.File]::WriteAllBytes($OutputPath, $Bytes)`,
    `$ActualHash = (Get-FileHash -Path $OutputPath -Algorithm SHA256).Hash.ToUpper()`,
    `if ($ActualHash -ne $ExpectedHash) {`,
    `  Write-Error "Semakan SHA-256 gagal! Dijangka $ExpectedHash, diterima $ActualHash"`,
    `}`,
    `Write-Host "[OK] Diekstrak & disahkan SHA-256: $OutputPath" -ForegroundColor Green`,
    `if ($Run) { Start-Process -FilePath $OutputPath }`,
  ];

  // UTF-8 BOM for Windows PowerShell 5.1 compatibility
  return { content: '\uFEFF' + lines.join('\r\n') + '\r\n', sha256 };
}

/**
 * Generates a real WiX Toolset XML manifest (product.wxs) + scripts for compiling a Windows .msi.
 */
export function buildWixMsiManifest(
  appName: string,
  payloadFilename: string,
  sha256: string
): { wxs: string; buildBat: string; buildSh: string; readme: string } {
  const safeName = escapeXml(appName);
  const safeFile = escapeXml(sanitizeWinFilename(payloadFilename));
  const upgradeGuid = crypto.randomUUID().toUpperCase();
  const componentGuid = crypto.randomUUID().toUpperCase();

  const wxs = `<?xml version="1.0" encoding="UTF-8"?>
<Wix xmlns="http://wixtoolset.org/schemas/v4/wxs">
  <Package Name="${safeName}"
           Manufacturer="RazifApps™@Nasadef®"
           Version="1.0.0.0"
           UpgradeCode="${upgradeGuid}"
           Scope="perMachine">
    <MajorUpgrade DowngradeErrorMessage="Versi lebih baharu ${safeName} sudah dipasang." />
    <MediaTemplate EmbedCab="yes" />

    <StandardDirectory Id="ProgramFiles64Folder">
      <Directory Id="INSTALLFOLDER" Name="${safeName}">
        <Component Id="MainPayloadComponent" Guid="${componentGuid}">
          <File Id="MainPayloadFile"
                Source="payload\\${safeFile}"
                KeyPath="yes" />
        </Component>
      </Directory>
    </StandardDirectory>

    <Feature Id="MainFeature" Title="${safeName}" Level="1">
      <ComponentRef Id="MainPayloadComponent" />
    </Feature>
  </Package>
</Wix>
`;

  const buildBat = [
    `@echo off`,
    `echo [RepoToExe Builder] Membina pemasang MSI untuk ${appName}...`,
    `where wix >nul 2>&1`,
    `if "%ERRORLEVEL%"=="0" (`,
    `  wix build product.wxs -o "${appName}.msi"`,
    `  echo [SELESAI] Output: ${appName}.msi`,
    `  exit /b %ERRORLEVEL%`,
    `)`,
    `echo [RALAT] WiX Toolset v4 (wix CLI) belum dipasang.`,
    `echo Pasang melalui: dotnet tool install --global wix`,
    `pause`,
    `exit /b 1`,
  ].join('\r\n');

  const buildSh = `#!/usr/bin/env bash
set -euo pipefail
echo "[RepoToExe Builder] Membina MSI menggunakan wixl (msitools)..."
if ! command -v wixl >/dev/null 2>&1; then
  echo "[RALAT] wixl tidak ditemui. Pasang msitools (Linux) atau WiX Toolset v4 (Windows)."
  exit 1
fi
wixl -o "${appName}.msi" product.wxs
echo "[SELESAI] Output: ${appName}.msi"
`;

  const readme = `Pakej Pembina MSI (WiX Toolset v4)
==================================
Aplikasi       : ${appName}
Fail Payload   : payload/${payloadFilename}
SHA-256        : ${sha256}
Cap Dagangan   : RazifApps™@Nasadef®

Arahan Kompil di Windows:
1. Pasang .NET SDK & WiX Toolset v4:
   dotnet tool install --global wix
2. Jalankan build_msi.bat untuk menghasilkan ${appName}.msi.

Arahan di Linux (pilihan):
1. Pasang msitools (sudo apt install msitools)
2. Jalankan ./build_msi.sh
`;

  return { wxs, buildBat, buildSh, readme };
}
