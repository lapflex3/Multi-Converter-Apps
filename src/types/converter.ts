export type UniversalTargetFormat = 'bin' | 'msi' | 'luac' | 'bat' | 'cmd' | 'ps1';

export type AppSourceFormat = 'zip' | 'apk' | 'exe';
export type AppTargetFormat = 'exe' | 'html5' | 'apk' | 'deb' | 'tar' | 'tgz' | UniversalTargetFormat;

export type ImageSourceFormat = 'jpg' | 'bmp' | 'webm' | 'avif';
export type ImageTargetFormat = 'sch' | 'svg' | 'gerber';

export type FileSourceFormat = 'txt' | 'docx' | 'html' | 'xls' | 'xlsx' | 'xml';
export type FileTargetFormat = 'bom' | 'svg' | UniversalTargetFormat;

export type DiskSourceFormat = 'iso' | 'img' | 'nrg';
export type DiskTargetFormat = 'vhdx';

export type ConverterCategory = 'app' | 'image' | 'file' | 'disk' | 'universal';

export interface ConversionRecord {
  id: string;
  category: ConverterCategory;
  inputFilename: string;
  inputFormat: string;
  outputFilename: string;
  outputFormat: string;
  outputSizeBytes: number;
  status: 'completed' | 'package_ready' | 'failed';
  summary: string;
  logs: string[];
  previewText?: string | null;
  previewSvg?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
  createdAt: string;
}

export interface BomRow {
  item: number;
  reference: string;
  partNumber: string;
  description: string;
  quantity: string;
  value: string;
  footprint: string;
  manufacturer: string;
  notes: string;
}

export interface PeHeaderInfo {
  isValidPe: boolean;
  architecture: string;
  subsystem: string;
  sections: number;
  compiledAt: string | null;
  entryPointRva: string | null;
}

export interface ApkInspectionInfo {
  isValidZip: boolean;
  hasAndroidManifest: boolean;
  hasClassesDex: boolean;
  entryCount: number;
  resourcesCount: number;
  nativeLibs: string[];
  sampleEntries: string[];
}
