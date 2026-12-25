import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCommandArgs,
  detectProjectFromFiles,
  detectProjectRoot,
  extractRepoNameFromGithubUrl,
  formatBytes,
  generateBuildScripts,
  generatePyInstallerSpec,
  normalizeOutputName,
  validateEntryPoint,
  validateGithubUrl,
  validateIconFilename,
  validateOutputDir,
} from './builderLogic';

test('validateGithubUrl accepts valid HTTPS GitHub repositories', () => {
  const res = validateGithubUrl('https://github.com/razif/demo-app');
  assert.equal(res.valid, true);
  assert.equal(res.normalized, 'https://github.com/razif/demo-app.git');

  const resGit = validateGithubUrl('https://github.com/org/tool.git');
  assert.equal(resGit.valid, true);
  assert.equal(resGit.normalized, 'https://github.com/org/tool.git');
});

test('validateGithubUrl rejects invalid hosts, non-HTTPS, and traversal segments', () => {
  assert.equal(validateGithubUrl('').valid, false);
  assert.equal(validateGithubUrl('http://github.com/a/b').valid, false);
  assert.equal(validateGithubUrl('http://localhost:8080/a/b').valid, false);
  assert.equal(validateGithubUrl('https://evil.example/a/b').valid, false);
  assert.equal(validateGithubUrl('https://github.com/only-owner').valid, false);
  assert.equal(validateGithubUrl('https://user:pass@github.com/a/b').valid, false);
});

test('extractRepoNameFromGithubUrl extracts clean stem', () => {
  assert.equal(extractRepoNameFromGithubUrl('https://github.com/razif/my-calc.git'), 'my-calc');
  assert.equal(extractRepoNameFromGithubUrl('invalid'), 'RepoApp');
});

test('normalizeOutputName sanitizes output names and enforces .exe suffix', () => {
  const ok = normalizeOutputName('Kalkulator Pro.exe');
  assert.equal(ok.valid, true);
  assert.equal(ok.stem, 'Kalkulator_Pro');
  assert.equal(ok.exeFilename, 'Kalkulator_Pro.exe');

  assert.equal(normalizeOutputName('').valid, false);
  assert.equal(normalizeOutputName('../escape').valid, false);
  assert.equal(normalizeOutputName('bad:name*').valid, false);
});

test('validateOutputDir rejects parent traversal segments and null bytes', () => {
  assert.equal(validateOutputDir('./dist_output').valid, true);
  assert.equal(validateOutputDir('').normalized, './dist_output');
  assert.equal(validateOutputDir('../../etc').valid, false);
  assert.equal(validateOutputDir('dist\0evil').valid, false);
});

test('validateIconFilename enforces .ico extension when provided', () => {
  assert.equal(validateIconFilename('').valid, true);
  assert.equal(validateIconFilename('app.ico').valid, true);
  assert.equal(validateIconFilename('logo.png').valid, false);
});

test('validateEntryPoint enforces safe relative paths', () => {
  assert.equal(validateEntryPoint('main.py', 'python').valid, true);
  assert.equal(validateEntryPoint('', 'python').valid, false);
  assert.equal(validateEntryPoint('../evil.py', 'python').valid, false);
  assert.equal(validateEntryPoint('/abs/path.py', 'python').valid, false);
  assert.equal(validateEntryPoint('readme.md', 'python').valid, false);
});

test('detectProjectRoot unwraps nested single archive folders', () => {
  assert.equal(
    detectProjectRoot(['demo-main/main.py', 'demo-main/requirements.txt']),
    'demo-main'
  );
  assert.equal(
    detectProjectRoot(['main.py', 'src/helper.py']),
    ''
  );
});

test('detectProjectFromFiles prioritizes Python and selects main.py', () => {
  const result = detectProjectFromFiles([
    'my-python-tool-main/helper.py',
    'my-python-tool-main/app.py',
    'my-python-tool-main/main.py',
    'my-python-tool-main/requirements.txt',
  ]);
  assert.equal(result.rootRelativePath, 'my-python-tool-main');
  assert.equal(result.projectKind, 'python');
  assert.equal(result.recommendedEntryPoint, 'main.py');
  assert.equal(result.hasRequirementsTxt, true);
  assert.equal(result.warnings.length, 0);
  assert.equal(result.recommendedOutputName, 'my-python-tool');
});

test('detectProjectFromFiles detects Node.js and emits non-Python warning', () => {
  const pkg = JSON.stringify({
    name: 'cli-helper',
    main: 'src/cli.js',
    dependencies: { chalk: '^5.0.0' },
  });
  const result = detectProjectFromFiles(
    ['cli-helper-main/package.json', 'cli-helper-main/src/cli.js'],
    pkg
  );
  assert.equal(result.projectKind, 'nodejs');
  assert.equal(result.recommendedEntryPoint, 'src/cli.js');
  assert.equal(result.hasPackageJson, true);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /bukan projek Python/i);
});

test('detectProjectFromFiles detects Electron apps with specific guidance', () => {
  const pkg = JSON.stringify({
    name: 'desktop-notes',
    main: 'electron/main.js',
    devDependencies: { electron: '^30.0.0' },
  });
  const result = detectProjectFromFiles(
    ['desktop-notes/package.json', 'desktop-notes/electron/main.js'],
    pkg
  );
  assert.equal(result.projectKind, 'electron');
  assert.match(result.warnings[0], /Electron/i);
});

test('buildCommandArgs generates exact PyInstaller CLI arguments safely', () => {
  const cmd = buildCommandArgs({
    projectKind: 'python',
    entryPoint: 'app.py',
    outputName: 'InventoriApp',
    bundleMode: 'onefile',
    consoleMode: 'windowed',
    outputDir: './dist_output',
    iconPath: 'icons/logo.ico',
  });
  assert.equal(cmd.tool, 'pyinstaller');
  assert.ok(cmd.args.includes('--onefile'));
  assert.ok(cmd.args.includes('--noconsole'));
  assert.ok(cmd.args.includes('--icon'));
  assert.ok(cmd.args.includes('icons/logo.ico'));
  assert.equal(cmd.args.at(-1), 'app.py');
});

test('buildCommandArgs generates Node.js pkg command for package.json projects', () => {
  const cmd = buildCommandArgs({
    projectKind: 'nodejs',
    entryPoint: 'index.js',
    outputName: 'HelperCLI',
    bundleMode: 'onefile',
    consoleMode: 'console',
    outputDir: './dist_output',
  });
  assert.equal(cmd.tool, 'pkg');
  assert.ok(cmd.displayCommand.includes('HelperCLI.exe'));
});

test('generatePyInstallerSpec and generateBuildScripts include output stem and mode flags', () => {
  const spec = generatePyInstallerSpec({
    projectKind: 'python',
    entryPoint: 'main.py',
    outputName: 'DemoGui',
    bundleMode: 'onefile',
    consoleMode: 'windowed',
    outputDir: './dist_output',
  });
  assert.match(spec, /name='DemoGui'/);
  assert.match(spec, /console=False/);

  const onedirSpec = generatePyInstallerSpec({
    projectKind: 'python',
    entryPoint: 'main.py',
    outputName: 'DemoDir',
    bundleMode: 'onedir',
    consoleMode: 'console',
    outputDir: './dist_output',
  });
  assert.match(onedirSpec, /COLLECT\(/);
  assert.match(onedirSpec, /console=True/);

  const scripts = generateBuildScripts({
    projectKind: 'python',
    entryPoint: 'main.py',
    outputName: 'DemoGui',
    bundleMode: 'onefile',
    consoleMode: 'windowed',
    outputDir: './dist_output',
  });
  assert.match(scripts.bat, /pyinstaller --onefile --noconsole/);
  assert.match(scripts.sh, /pyinstaller --onefile --noconsole/);
});

test('formatBytes formats human-readable sizes', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.00 MB');
});
