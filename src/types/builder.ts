export type ProjectSourceType = 'github' | 'zip' | 'local' | 'sample';

export type ProjectKind = 'python' | 'nodejs' | 'electron' | 'unknown';

export type BundleMode = 'onefile' | 'onedir';

export type ConsoleMode = 'console' | 'windowed';

export type BuildStatus =
  | 'idle'
  | 'running'
  | 'completed'
  | 'artifact_ready'
  | 'failed'
  | 'cancelled';

export interface AnalyzedProject {
  workspaceId: string;
  projectName: string;
  sourceType: ProjectSourceType;
  sourceLabel: string;
  rootRelativePath: string;
  projectKind: ProjectKind;
  entryPoints: string[];
  recommendedEntryPoint: string;
  recommendedOutputName: string;
  fileCount: number;
  hasRequirementsTxt: boolean;
  hasPyprojectToml: boolean;
  hasPackageJson: boolean;
  sampleFiles: string[];
  warnings: string[];
  analyzedAt: string;
}

export interface BuildConfig {
  workspaceId: string;
  projectName: string;
  sourceType: ProjectSourceType;
  sourceLabel: string;
  projectKind: ProjectKind;
  entryPoint: string;
  outputName: string;
  bundleMode: BundleMode;
  consoleMode: ConsoleMode;
  outputDir: string;
  iconFilename?: string | null;
  iconStoredPath?: string | null;
}

export interface BuildArtifactFile {
  name: string;
  sizeBytes: number;
  kind: 'executable' | 'spec' | 'script' | 'manifest' | 'archive';
}

export interface BuildRecord {
  id: string;
  projectName: string;
  sourceType: ProjectSourceType;
  sourceLabel: string;
  projectKind: ProjectKind;
  entryPoint: string;
  outputName: string;
  exeFilename: string;
  bundleMode: BundleMode;
  consoleMode: ConsoleMode;
  outputDir: string;
  status: BuildStatus;
  command: string;
  logs: string[];
  artifacts: BuildArtifactFile[];
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  exitCode: number | null;
  errorMessage: string | null;
  iconFilename?: string | null;
}

export interface EnvironmentInfo {
  platform: string;
  arch: string;
  nodeVersion: string;
  pythonAvailable: boolean;
  pythonVersion: string | null;
  pyinstallerAvailable: boolean;
  pyinstallerVersion: string | null;
  gitAvailable: boolean;
  gitVersion: string | null;
  pkgAvailable: boolean;
  pkgVersion: string | null;
  isElectronDesktop: boolean;
  defaultOutputDir: string;
  tempWorkspaceRoot: string;
  ffmpegAvailable?: boolean;
  ffmpegVersion?: string | null;
  dpkgDebAvailable?: boolean;
  dotnetAvailable?: boolean;
  dotnetVersion?: string | null;
  wixAvailable?: boolean;
  qemuImgAvailable?: boolean;
  luacAvailable?: boolean;
}

export interface AppSettings {
  defaultOutputDir: string;
  defaultBundleMode: BundleMode;
  defaultConsoleMode: ConsoleMode;
  maxUploadSizeMb: number;
  autoCleanupHours: number;
  allowNodePkgFallback: boolean;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  details: string;
}

export interface AdminDashboardData {
  settings: AppSettings;
  environment: EnvironmentInfo;
  stats: {
    totalBuilds: number;
    completedBuilds: number;
    artifactReadyBuilds: number;
    failedBuilds: number;
    activeWorkspaces: number;
    workspaceSizeBytes: number;
    outputSizeBytes: number;
  };
  auditLogs: AuditLogEntry[];
}

export interface AdminAuthState {
  configured: boolean;
  envOverride: boolean;
  authenticated: boolean;
  username: string | null;
}
