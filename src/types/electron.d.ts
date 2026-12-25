export interface RepoToExeDesktopBridge {
  isElectron: boolean;
  selectFolder: () => Promise<string | null>;
  selectIcon: () => Promise<string | null>;
  selectZip: () => Promise<string | null>;
  openOutputFolder: (
    targetPath: string
  ) => Promise<{ ok: boolean; path: string; error: string | null }>;
  getAppInfo: () => Promise<{
    isElectron: boolean;
    platform: string;
    arch: string;
    electronVersion: string;
    nodeVersion: string;
  }>;
  runLocalBuild: (payload: {
    buildId: string;
    executable: string;
    args: string[];
    cwd?: string;
  }) => Promise<{ ok: boolean; exitCode?: number | null; error?: string }>;
  cancelLocalBuild: (buildId: string) => Promise<boolean>;
  onBuildLog: (
    callback: (data: { buildId: string; stream: 'stdout' | 'stderr'; text: string }) => void
  ) => () => void;
}

declare global {
  interface Window {
    repoToExeDesktop?: RepoToExeDesktopBridge;
  }
}

export {};
