#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveHudExecutable } from '../sidecars/context_panel/platform.mjs';

const SOURCE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = ['plugin.json', 'README.md', 'GUIDE.md', 'VALIDATION.md', 'LICENSE', 'assets', 'sidecars'];

function parseArgs(argv) {
  const options = {
    pluginDir: join(homedir(), '.gemini', 'config', 'plugins', 'context-monitor'),
    projectDir: SOURCE,
    checkOnly: false,
    dryRun: false,
  };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--check-only') options.checkOnly = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--plugin-dir' || arg === '--project-dir') {
      const value = argv[++index];
      if (!value || value.startsWith('--')) throw new Error(`Missing path for ${arg}`);
      options[arg === '--plugin-dir' ? 'pluginDir' : 'projectDir'] = resolve(value);
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/install.mjs [--check-only] [--dry-run] [--plugin-dir <path>] [--project-dir <path>]');
      process.exit(0);
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function checkEnvironment() {
  const windows = process.platform === 'win32';
  const mac = process.platform === 'darwin';
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  const powershell = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const compiler = ['Framework64', 'Framework']
    .map((folder) => join(systemRoot, 'Microsoft.NET', folder, 'v4.0.30319', 'csc.exe'))
    .find((file) => existsSync(file));
  let hasSwiftc = false;
  if (mac) {
    try {
      execFileSync('/usr/bin/xcrun', ['--find', 'swiftc'], { stdio: 'ignore' });
      hasSwiftc = true;
    } catch {}
  }
  const nodeSupported = Number(process.versions.node.split('.')[0]) >= 22;
  return {
    ok: nodeSupported && (windows ? Boolean(compiler && existsSync(powershell)) : mac && hasSwiftc),
    os: process.platform,
    nodeVersion: process.versions.node,
    nodeSupported,
    hasSwiftc,
    compiler: windows ? compiler || null : null,
    powershell: windows ? powershell : null,
  };
}

function containsPath(parent, child) {
  const path = relative(parent, child);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`));
}

function validateDestination(projectDir, pluginDir) {
  if (containsPath(pluginDir, projectDir)) throw new Error('The plugin destination contains the source project. Choose a separate destination.');
  if (existsSync(pluginDir)) {
    let name;
    try { name = JSON.parse(readFileSync(join(pluginDir, 'plugin.json'), 'utf8')).name; } catch {}
    if (name !== 'context-monitor') throw new Error(`The destination already exists and belongs to another directory: ${pluginDir}`);
  }
}

function helperNeedsBuild(projectDir, helperExe) {
  if (!existsSync(helperExe)) return true;
  const inputs = process.platform === 'win32'
    ? ['src/windows_context_hud.cs', 'scripts/build_hud_helper.ps1']
    : ['src/macos_context_hud.swift', 'scripts/build_hud_helper.sh', 'Info.plist'];
  return inputs.some((file) => statSync(join(projectDir, file)).mtimeMs > statSync(helperExe).mtimeMs);
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const environment = checkEnvironment();
  if (options.checkOnly) {
    console.log(JSON.stringify({ ok: environment.ok, checkOnly: true, environment }, null, 2));
    process.exitCode = environment.ok ? 0 : 1;
    return;
  }
  if (!environment.ok) throw new Error(`Build requirements are missing: ${JSON.stringify(environment)}`);
  for (const file of ASSETS) {
    if (!existsSync(join(options.projectDir, file))) throw new Error(`Missing project file: ${file}`);
  }
  validateDestination(options.projectDir, options.pluginDir);
  const helperExe = resolveHudExecutable(options.projectDir);
  if (options.dryRun) {
    console.log(JSON.stringify({
      ok: true, dryRun: true, ...options, assetsToCopy: ASSETS,
      helperExe, helperNeedsBuild: helperNeedsBuild(options.projectDir, helperExe), environment,
    }, null, 2));
    return;
  }
  if (helperNeedsBuild(options.projectDir, helperExe)) {
    if (process.platform === 'win32') {
      execFileSync(environment.powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', join(options.projectDir, 'scripts', 'build_hud_helper.ps1')], { stdio: 'inherit', windowsHide: true });
    } else {
      execFileSync('/bin/zsh', [join(options.projectDir, 'scripts', 'build_hud_helper.sh')], { stdio: 'inherit' });
    }
  }
  mkdirSync(dirname(options.pluginDir), { recursive: true });
  // Stage outside the watched plugins directory so the host loads only the completed package.
  const stage = mkdtempSync(join(dirname(dirname(options.pluginDir)), '.context-monitor-install-'));
  const backup = `${stage}.previous`;
  try {
    for (const item of ASSETS) {
      cpSync(join(options.projectDir, item), join(stage, item), { recursive: true });
    }
    // Installed packages resolve their own helper, independently of the checkout's location.
    rmSync(join(stage, 'sidecars', 'context_panel', 'monitor-path.json'), { force: true });
    mkdirSync(join(stage, 'bin'), { recursive: true });
    const helper = process.platform === 'win32' ? 'ContextHUDHelper.exe' : 'ContextHUDHelper.app';
    cpSync(join(options.projectDir, 'bin', helper), join(stage, 'bin', helper), { recursive: true });
    if (existsSync(join(options.pluginDir, '.runtime'))) {
      cpSync(join(options.pluginDir, '.runtime'), join(stage, '.runtime'), { recursive: true });
    }
    if (existsSync(options.pluginDir)) {
      try { renameSync(options.pluginDir, backup); } catch (error) {
        if (process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) {
          throw new Error(`Exit Antigravity before updating context-monitor, then run this installer again. ${error.message}`);
        }
        throw error;
      }
    }
    try {
      renameSync(stage, options.pluginDir);
    } catch (error) {
      if (existsSync(backup)) renameSync(backup, options.pluginDir);
      throw error;
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  rmSync(backup, { recursive: true, force: true });
  console.log(JSON.stringify({
    ok: true, pluginDir: options.pluginDir,
    helperExe: resolveHudExecutable(options.pluginDir),
    nextStep: 'Open Antigravity → Customizations → Installed → 上下文与缓存监控 and enable it.',
  }, null, 2));
}

try { main(); } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
