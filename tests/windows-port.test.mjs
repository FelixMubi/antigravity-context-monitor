import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveAppStoragePath, resolveHudExecutable } from '../sidecars/context_panel/platform.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
mkdirSync(join(root, '.runtime'), { recursive: true });
const temporary = mkdtempSync(join(root, '.runtime', 'port-tests-'));
after(() => rmSync(temporary, { recursive: true, force: true }));

function installer(...args) {
  return spawnSync(process.execPath, [join(root, 'scripts', 'install.mjs'), ...args], {
    encoding: 'utf8', windowsHide: true,
  });
}

test('Windows and macOS resolve their own HUD executables and theme paths', () => {
  assert.equal(resolveHudExecutable(root, 'win32'), join(root, 'bin', 'ContextHUDHelper.exe'));
  assert.equal(resolveHudExecutable(root, 'darwin'), join(root, 'bin', 'ContextHUDHelper.app', 'Contents', 'MacOS', 'ContextHUDHelper'));
  assert.equal(resolveHudExecutable(root, 'linux'), null);
  assert.equal(resolveAppStoragePath('win32', { APPDATA: temporary }, root), join(temporary, 'Antigravity', 'app_storage.json'));
  assert.equal(resolveAppStoragePath('win32', {}, root), join(root, 'AppData', 'Roaming', 'Antigravity', 'app_storage.json'));
  assert.equal(resolveAppStoragePath('darwin', {}, root), join(root, 'Library', 'Application Support', 'Antigravity', 'app_storage.json'));
});

test('environment checks and dry runs leave the installation directory untouched', () => {
  const destination = join(temporary, 'dry run 预演');
  const check = installer('--check-only');
  assert.equal(check.status, 0, check.stderr);
  assert.equal(JSON.parse(check.stdout).ok, true);
  const dryRun = installer('--dry-run', '--plugin-dir', destination);
  assert.equal(dryRun.status, 0, dryRun.stderr);
  assert.equal(JSON.parse(dryRun.stdout).pluginDir, destination);
  assert.equal(existsSync(destination), false);
});

test('invalid arguments and source-directory destinations fail before writing', () => {
  for (const args of [['--plugin-dir'], ['--unknown'], ['--plugin-dir', root], ['--plugin-dir', resolve(root, '..')]]) {
    assert.notEqual(installer(...args).status, 0);
  }
  assert.equal(existsSync(join(root, 'plugin.json')), true);
});

test('installation includes the helper and license and preserves state on reinstall', () => {
  const destination = join(temporary, 'installed 插件 with spaces');
  const first = installer('--plugin-dir', destination);
  assert.equal(first.status, 0, first.stderr);
  assert.ok(existsSync(resolveHudExecutable(destination)));
  assert.ok(existsSync(join(destination, 'LICENSE')));
  assert.equal(existsSync(join(destination, 'sidecars', 'context_panel', 'monitor-path.json')), false);
  const stateDir = join(destination, '.runtime', 'sidecar_state');
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(join(stateDir, 'context_monitor_state.json'), '{"hudLocked":true}');
  const second = installer('--plugin-dir', destination);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(JSON.parse(readFileSync(join(stateDir, 'context_monitor_state.json'))).hudLocked, true);
});

test('an existing unrelated directory survives an attempted installation', () => {
  const destination = join(temporary, 'unrelated');
  mkdirSync(destination);
  writeFileSync(join(destination, 'keep.txt'), 'keep');
  assert.notEqual(installer('--plugin-dir', destination).status, 0);
  assert.equal(readFileSync(join(destination, 'keep.txt'), 'utf8'), 'keep');
});

test('a Windows directory lock leaves the installed version intact with an actionable error', {
  skip: process.platform !== 'win32',
}, async () => {
  const destination = join(temporary, 'locked-plugin');
  assert.equal(installer('--plugin-dir', destination).status, 0);
  const originalManifest = readFileSync(join(destination, 'plugin.json'), 'utf8');
  const child = spawn(process.execPath, ['-e', "process.stdout.write('ready\\n'); setInterval(() => {}, 1000)"], {
    cwd: destination, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  try {
    await once(child.stdout, 'data');
    const result = installer('--plugin-dir', destination);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Exit Antigravity before updating/);
    assert.equal(readFileSync(join(destination, 'plugin.json'), 'utf8'), originalManifest);
  } finally {
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }
});

async function startStandalone(projectDir, dataDir) {
  const child = spawn(process.execPath, [join(root, 'sidecars', 'context_panel', 'main.mjs')], {
    env: {
      ...process.env,
      CONTEXT_MONITOR_PROJECT: projectDir,
      CONTEXT_MONITOR_DATA_DIR: dataDir,
      ANTIGRAVITY_EXECUTABLE_DATA_DIR: '',
      ANTIGRAVITY_SIDECAR_WEB_PORT: '',
      ANTIGRAVITY_LS_ADDRESS: '',
      ANTIGRAVITY_CSRF_TOKEN: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let errors = '';
  child.stderr.on('data', (chunk) => { errors += chunk; });
  const lines = createInterface({ input: child.stdout });
  const hudUrl = await Promise.race([
    once(lines, 'line').then(([line]) => JSON.parse(line).hudUrl),
    once(child, 'exit').then(([code]) => { throw new Error(`Sidecar exited ${code}: ${errors}`); }),
    new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error(`Sidecar startup timed out: ${errors}`)), 5000);
      timer.unref();
    }),
  ]);
  return {
    hudUrl,
    async stop() {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
      lines.close();
      assert.equal(errors, '');
    },
  };
}

test('standalone metrics parse Windows CRLF, cache totals, partial records and persisted offsets', async () => {
  const projectDir = join(temporary, 'runtime 项目');
  const dataDir = join(temporary, 'agy-data');
  const conversationId = '12345678-1234-1234-1234-123456789abc';
  const logs = join(dataDir, 'brain', conversationId, '.system_generated', 'logs');
  mkdirSync(logs, { recursive: true });
  const entries = [
    { source: 'USER_EXPLICIT', content: '<USER_REQUEST>Windows 测试</USER_REQUEST>' },
    { step_index: 1, model: 'claude-sonnet', input_tokens: 100, cache_read_tokens: 0, output_tokens: 20 },
    { step_index: 2, model: 'claude-sonnet', input_tokens: 50, cache_read_tokens: 150, output_tokens: 30 },
  ];
  writeFileSync(join(logs, 'transcript.jsonl'), entries.map(JSON.stringify).join('\r\n') + '\r\n{"input_tokens":');
  let monitor = await startStandalone(projectDir, dataDir);
  try {
    const result = await (await fetch(monitor.hudUrl)).json();
    assert.equal(result.activeConversation.contextTokens, 200);
    assert.equal(result.activeConversation.cacheHitRate, 75);
    assert.equal(result.activeConversation.cumulativeCacheHitRate, 50);
    assert.equal(result.activeConversation.contextLimit, 200000);
    assert.equal(result.activeConversation.totalTurns, 2);
    assert.equal(result.activeConversation.title, 'Windows 测试');
    const offsetUrl = new URL('/api/hud-offset', monitor.hudUrl);
    await fetch(offsetUrl, { method: 'POST', body: JSON.stringify({ offsetX: 42, offsetY: -19, hudLocked: true }) });
    const updated = await (await fetch(monitor.hudUrl)).json();
    assert.equal(updated.offsetX, 42);
    assert.equal(updated.offsetY, -19);
    assert.equal(updated.hudLocked, true);
    const selectionUrl = new URL('/api/hud-selection', monitor.hudUrl);
    await fetch(selectionUrl, { method: 'POST', body: JSON.stringify({
      modelLabel: 'Claude Sonnet 5.5 Medium', conversationId: 'bbbbbbbb-1111-2222-3333-444444444444', conversationKnown: true,
    }) });
    const unrecorded = await (await fetch(monitor.hudUrl)).json();
    assert.equal(unrecorded.activeConversation, null);
    assert.equal(unrecorded.usage.family, 'claude-gpt');
    await fetch(selectionUrl, { method: 'POST', body: JSON.stringify({
      modelLabel: 'Gemini 4 Carbon Medium', conversationId: '', conversationKnown: true,
    }) });
    const draft = await (await fetch(monitor.hudUrl)).json();
    assert.equal(draft.activeConversation, null);
    assert.equal(draft.usage.family, 'gemini');
  } finally { await monitor.stop(); }
  monitor = await startStandalone(projectDir, dataDir);
  try {
    const restored = await (await fetch(monitor.hudUrl)).json();
    assert.equal(restored.offsetX, 42);
    assert.equal(restored.hudLocked, true);
  } finally { await monitor.stop(); }
});

test('missing transcripts produce an empty dashboard', async () => {
  const monitor = await startStandalone(join(temporary, 'empty-project'), join(temporary, 'no-data'));
  try {
    const result = await (await fetch(monitor.hudUrl)).json();
    assert.equal(result.activeConversation, null);
    assert.equal(result.ok, true);
  } finally { await monitor.stop(); }
});

test('the conversation dashboard includes all local conversations beyond the first fifteen', () => {
  const dataDir = join(temporary, 'all-conversations');
  for (let index = 0; index < 18; index++) {
    const id = `aaaaaaaa-bbbb-cccc-dddd-${index.toString(16).padStart(12, '0')}`;
    const logs = join(dataDir, 'brain', id, '.system_generated', 'logs');
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, 'transcript.jsonl'), JSON.stringify({
      step_index: 1, model: 'gemini-4-carbon-medium', input_tokens: 100, cache_read_tokens: index * 100, output_tokens: 20,
    }));
  }
  const moduleUrl = new URL('../sidecars/context_panel/main.mjs', import.meta.url).href;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',
    `const {buildDashboardSnapshot}=await import(${JSON.stringify(moduleUrl)}); const snapshot=await buildDashboardSnapshot(); console.log(JSON.stringify({testSnapshot:snapshot})); process.exit(0);`,
  ], {
    env: {
      ...process.env, CONTEXT_MONITOR_PROJECT: join(temporary, 'all-conversations-project'), CONTEXT_MONITOR_DATA_DIR: dataDir,
      ANTIGRAVITY_EXECUTABLE_DATA_DIR: '', ANTIGRAVITY_SIDECAR_WEB_PORT: '', ANTIGRAVITY_LS_ADDRESS: '', ANTIGRAVITY_CSRF_TOKEN: '',
    }, encoding: 'utf8', windowsHide: true, timeout: 10000,
  });
  assert.equal(result.status, 0, result.stderr);
  const line = result.stdout.split(/\r?\n/).find((line) => line.startsWith('{"testSnapshot":'));
  const snapshot = JSON.parse(line).testSnapshot;
  assert.equal(snapshot.conversations.length, 18);
  assert.ok(snapshot.conversations.some((conversation) => conversation.id.endsWith('000000000000')));
  assert.ok(snapshot.conversations.some((conversation) => conversation.id.endsWith('000000000011')));
});

test('the Windows HUD exits when its parent Sidecar process exits', {
  skip: process.platform !== 'win32', timeout: 10000,
}, async () => {
  let receivedMetrics;
  const firstPoll = new Promise((resolve) => { receivedMetrics = resolve; });
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, hudVisible: false }));
    receivedMetrics();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const parent = spawn(process.execPath, ['-e', "process.stdout.write('ready\\n'); setInterval(() => {}, 1000)"], {
    stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
  });
  await once(parent.stdout, 'data');
  const helper = spawn(resolveHudExecutable(root), [
    '--api-url', `http://127.0.0.1:${server.address().port}/api/hud-metrics`, '--parent-pid', String(parent.pid),
  ], { stdio: 'ignore', windowsHide: true });
  try {
    await Promise.race([
      firstPoll,
      once(helper, 'exit').then(([code]) => { throw new Error(`HUD exited before polling metrics: ${code}`); }),
      new Promise((_, reject) => { setTimeout(() => reject(new Error('HUD did not poll metrics')), 5000).unref(); }),
    ]);
    const parentExited = once(parent, 'exit');
    const helperExited = once(helper, 'exit');
    parent.kill();
    await parentExited;
    const [code] = await Promise.race([
      helperExited,
      new Promise((_, reject) => { setTimeout(() => reject(new Error('HUD remained after parent exit')), 3000).unref(); }),
    ]);
    assert.equal(code, 0);
  } finally {
    if (parent.exitCode === null) parent.kill();
    if (helper.exitCode === null) helper.kill();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('the Windows HUD stays on one row with full metric labels and severity colors', {
  skip: process.platform !== 'win32',
}, () => {
  const compiler = join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  const executable = join(temporary, 'HudLayoutTests.exe');
  const build = spawnSync(compiler, [
    '/nologo', '/target:exe', '/main:ContextMonitor.HudLayoutTests', '/utf8output', `/out:${executable}`,
    '/reference:System.dll', '/reference:System.Core.dll', '/reference:System.Drawing.dll',
    '/reference:System.Windows.Forms.dll', '/reference:System.Net.Http.dll', '/reference:System.Web.Extensions.dll',
    ...['UIAutomationClient.dll', 'UIAutomationTypes.dll', 'WindowsBase.dll'].map((name) => `/reference:${join(compiler, '..', 'WPF', name)}`),
    join(root, 'src', 'windows_context_hud.cs'), join(root, 'tests', 'windows-hud-layout.cs'),
  ], { encoding: 'utf8', windowsHide: true });
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const result = spawnSync(executable, [], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /112 expanded layouts and 4 compact layouts passed/);
  assert.match(result.stdout, /host surface colors and severity colors passed/);
});
