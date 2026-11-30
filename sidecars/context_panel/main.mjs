import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveAppStoragePath, resolveHudExecutable } from './platform.mjs';
import { createUsageMonitor, modelFamily } from './usage.mjs';

let SidecarApp;
let Response;
if (process.env.ANTIGRAVITY_SIDECAR_WEB_PORT) {
  const sdk = await import('sidecar_sdk');
  SidecarApp = sdk.SidecarApp;
  Response = sdk.Response;
} else {
  // Fallback for standalone testing outside Antigravity
  Response = class {
    constructor(body, { contentType = 'text/plain', status = 200, headers } = {}) {
      this.body = body;
      this.contentType = contentType;
      this.status = status;
      this.headers = headers;
    }
  };
  SidecarApp = class {
    #pages = new Map();
    #apis = new Map();
    get config() { return { projectId: '', conversationId: '' }; }
    page(p, h) { this.#pages.set(p, h); }
    api(p, h, m = 'POST') {
      if (!this.#apis.has(p)) this.#apis.set(p, new Map());
      this.#apis.get(p).set(m.toUpperCase(), h);
    }
    run() { return Promise.resolve(); }
  };
}

const __dirname = dirname(fileURLToPath(import.meta.url));

function resolveMonitorProject() {
  if (process.env.CONTEXT_MONITOR_PROJECT) return process.env.CONTEXT_MONITOR_PROJECT;
  try {
    const { projectDir } = JSON.parse(readFileSync(join(__dirname, 'monitor-path.json'), 'utf8'));
    if (typeof projectDir === 'string' && isAbsolute(projectDir)) return projectDir;
  } catch {}
  return resolve(__dirname, '..', '..');
}

const MONITOR_PROJECT = resolveMonitorProject();
const HUD_EXECUTABLE = resolveHudExecutable(MONITOR_PROJECT);
const ID_RE = /^[0-9a-f-]{8,}$/i;

function resolvePaths() {
  const execData = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
  if (execData) {
    let appData = process.env.CONTEXT_MONITOR_DATA_DIR || join(homedir(), '.gemini', 'antigravity');
    for (let d = execData; d !== dirname(d); d = dirname(d)) {
      if (basename(d) === 'sidecar_data') {
        appData = dirname(d);
        break;
      }
    }
    mkdirSync(execData, { recursive: true });
    return { appData, dataDir: execData };
  }
  const appData = process.env.CONTEXT_MONITOR_DATA_DIR || join(homedir(), '.gemini', 'antigravity');
  const dataDir = join(MONITOR_PROJECT, '.runtime', 'sidecar_state');
  mkdirSync(dataDir, { recursive: true });
  return { appData, dataDir };
}

const { appData: APP_DATA_DIR, dataDir: STATE_DIR } = resolvePaths();
const BRAIN_DIR = join(APP_DATA_DIR, 'brain');
const STATE_FILE = join(STATE_DIR, 'context_monitor_state.json');
const AGY_APP_STORAGE_FILE = resolveAppStoragePath();

function readAntigravityLayoutAndTheme(activeConvId) {
  const result = {
    theme: 'light', // 'light' | 'dark'
    surfaceColor: '#FFFFFF',
    sidebarWidthPx: 256,
    auxPaneOpen: false,
    auxPaneWidthPct: 43,
    overviewOpen: false,
  };
  try {
    if (!existsSync(AGY_APP_STORAGE_FILE)) return result;
    const raw = JSON.parse(readFileSync(AGY_APP_STORAGE_FILE, 'utf-8'));

    if (typeof raw.hubSurfaceBackgroundColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.hubSurfaceBackgroundColor)) {
      result.surfaceColor = raw.hubSurfaceBackgroundColor;
      const r = parseInt(raw.hubSurfaceBackgroundColor.slice(1, 3), 16);
      const g = parseInt(raw.hubSurfaceBackgroundColor.slice(3, 5), 16);
      const b = parseInt(raw.hubSurfaceBackgroundColor.slice(5, 7), 16);
      const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      result.theme = luminance < 0.5 ? 'dark' : 'light';
    }

    const parsedAuxWidth = Number(raw.auxPaneWidth);
    if (Number.isFinite(parsedAuxWidth) && parsedAuxWidth > 5 && parsedAuxWidth <= 90) {
      result.auxPaneWidthPct = parsedAuxWidth;
    }

    const parsedSidebarWidth = raw.sidebarWidth == null ? NaN : Number(raw.sidebarWidth);
    if (Number.isFinite(parsedSidebarWidth) && parsedSidebarWidth >= 0 && parsedSidebarWidth <= 600) {
      result.sidebarWidthPx = parsedSidebarWidth;
    }

    // Check if the current conversation has open tabs in aux-pane-v2-session or aux-pane-session
    let v2HasTabs = false;
    if (typeof raw['aux-pane-v2-session'] === 'string' && activeConvId) {
      try {
        const v2 = JSON.parse(raw['aux-pane-v2-session']);
        const pane = v2?.conversationPanes?.[activeConvId];
        if (pane && Array.isArray(pane.tabs) && pane.tabs.length > 0 && pane.activeTabId && pane.activeTabId !== 'newTab__empty') {
          v2HasTabs = true;
        }
        if (v2?.overviewPanelOpen && typeof v2.overviewPanelOpen[activeConvId] === 'boolean') {
          result.overviewOpen = v2.overviewPanelOpen[activeConvId];
        }
      } catch {}
    }

    let v1PaneOpen = null;
    if (typeof raw['aux-pane-session'] === 'string' && activeConvId) {
      try {
        const v1 = JSON.parse(raw['aux-pane-session']);
        const pane = v1?.conversationPanes?.[activeConvId];
        if (pane && typeof pane.isPaneOpen === 'boolean') {
          v1PaneOpen = pane.isPaneOpen;
        }
      } catch {}
    }

    // Also check if our own sidecar viewer or voice-companion viewer is actively visible in Aux Pane
    const liveViewerConv = activeViewerConversationId();
    if (liveViewerConv && liveViewerConv === activeConvId) {
      result.auxPaneOpen = true;
    } else if (v2HasTabs) {
      result.auxPaneOpen = true;
    } else if (v1PaneOpen !== null) {
      result.auxPaneOpen = v1PaneOpen;
    }
  } catch {}
  return result;
}

const DEFAULT_STATE = {
  hudVisible: true,
  hudLocked: false,
  alwaysOnTop: false,
  compactMode: false,
  positionPreset: 'bottom-input',
  offsetX: 0,
  offsetY: 0,
  opacity: 0.96,
  followMode: 'auto', // 'auto' | 'pinned'
  pinnedConversationId: '',
  customContextLimit: 0, // 0 = auto detect by model
};

function loadState() {
  try {
    if (existsSync(STATE_FILE)) {
      const raw = JSON.parse(readFileSync(STATE_FILE, 'utf-8'));
      return {
        hudVisible: typeof raw.hudVisible === 'boolean' ? raw.hudVisible : DEFAULT_STATE.hudVisible,
        hudLocked: typeof raw.hudLocked === 'boolean' ? raw.hudLocked : DEFAULT_STATE.hudLocked,
        alwaysOnTop: typeof raw.alwaysOnTop === 'boolean' ? raw.alwaysOnTop : DEFAULT_STATE.alwaysOnTop,
        compactMode: typeof raw.compactMode === 'boolean' ? raw.compactMode : DEFAULT_STATE.compactMode,
        positionPreset: ['bottom-input', 'bottom-left', 'bottom-right', 'top-center'].includes(raw.positionPreset)
          ? raw.positionPreset
          : DEFAULT_STATE.positionPreset,
        offsetX: Number.isFinite(raw.offsetX) ? Number(raw.offsetX) : 0,
        offsetY: Number.isFinite(raw.offsetY) ? Number(raw.offsetY) : 0,
        opacity: Number.isFinite(raw.opacity) ? Math.max(0.35, Math.min(1, Number(raw.opacity))) : 0.96,
        followMode: raw.followMode === 'pinned' ? 'pinned' : 'auto',
        pinnedConversationId: typeof raw.pinnedConversationId === 'string' ? raw.pinnedConversationId : '',
        customContextLimit: Number.isFinite(raw.customContextLimit) && raw.customContextLimit >= 0 ? Number(raw.customContextLimit) : 0,
      };
    }
  } catch {}
  return { ...DEFAULT_STATE };
}

const state = loadState();
const readUsage = createUsageMonitor();
let observedSelection = { modelLabel: '', conversationId: '', at: 0 };

function currentSelection() {
  return Date.now() - observedSelection.at < 3500 ? observedSelection : null;
}

function saveState() {
  try {
    writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
  } catch {}
}

// ---------------------------------------------------------------------------
// Model Context Window Limit & Friendly Label Resolution
// ---------------------------------------------------------------------------
function resolveModelMeta(modelStr) {
  const m = String(modelStr || '').toLowerCase();
  let limit = 1_048_576; // 1M default for Gemini
  if (m.includes('claude')) {
    limit = m.includes('1m') ? 1_000_000 : 200_000;
  } else if (m.includes('gpt-4') || m.includes('o1') || m.includes('o3')) {
    limit = 200_000;
  }

  let label = modelStr || 'Unknown Model';
  if (m.includes('argon')) {
    const effort = m.endsWith('-high') ? 'High' : m.endsWith('-low') ? 'Low' : 'Medium';
    label = `Gemini 4 Argon (${effort})`;
  } else if (m.includes('neon')) {
    label = 'Gemini 4 Neon';
  } else if (m.includes('flash-lite')) {
    label = 'Gemini Flash Lite';
  } else if (m.includes('flash')) {
    label = 'Gemini Flash';
  } else if (m.includes('pro')) {
    label = 'Gemini Pro';
  } else if (m.includes('sonnet')) {
    label = 'Claude Sonnet';
  } else if (m.includes('opus')) {
    label = 'Claude Opus';
  }

  if (state.customContextLimit > 0) {
    limit = state.customContextLimit;
  }
  return { limit, label };
}

// ---------------------------------------------------------------------------
// Transcript Parsing & Token / Cache Calculation
// ---------------------------------------------------------------------------
const parseCache = new Map(); // convId -> { mtimeMs, size, data }

function extractTitleFromLines(lines, fallbackId) {
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      if (obj.source === 'USER_EXPLICIT' && typeof obj.content === 'string') {
        const m = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(obj.content);
        const content = m ? m[1] : obj.content;
        const voiceText = /^【语音对话】[\s\S]*?\n\n用户说：([\s\S]*)$/.exec(content)?.[1];
        const raw = (voiceText ?? content).replace(/\s+/g, ' ').trim();
        if (raw) return raw.slice(0, 42) + (raw.length > 42 ? '…' : '');
      }
    } catch {}
  }
  return `会话 ${fallbackId.slice(0, 8)}`;
}

export function parseConversationTranscript(convId, logPath, mtimeMs = 0) {
  try {
    const st = statSync(logPath);
    const cached = parseCache.get(convId);
    if (cached && cached.size === st.size && cached.mtimeMs === st.mtimeMs && cached.customLimit === state.customContextLimit) {
      return cached.data;
    }

    const content = readFileSync(logPath, 'utf-8');
    const lines = content.split('\n');
    const title = extractTitleFromLines(lines.slice(0, 30), convId);

    const turns = [];
    let latestModel = '';
    let sumInputTokens = 0;
    let sumCacheReadTokens = 0;
    let sumOutputTokens = 0;

    for (const line of lines) {
      if (!line.trim()) continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      if (typeof obj.input_tokens === 'number') {
        const inputTok = Math.max(0, Number(obj.input_tokens || 0));
        const cacheTok = Math.max(0, Number(obj.cache_read_tokens || 0));
        const outTok = Math.max(0, Number(obj.output_tokens || 0));
        const totalPrompt = inputTok + cacheTok;
        const hitRate = totalPrompt > 0 ? (cacheTok / totalPrompt) * 100 : 0;
        if (obj.model) latestModel = String(obj.model);

        sumInputTokens += inputTok;
        sumCacheReadTokens += cacheTok;
        sumOutputTokens += outTok;

        turns.push({
          stepIndex: obj.step_index ?? turns.length + 1,
          model: obj.model || latestModel,
          createdAt: obj.created_at || '',
          contextTokens: totalPrompt,
          cacheReadTokens: cacheTok,
          uncachedInputTokens: inputTok,
          outputTokens: outTok,
          cacheHitRate: Number(hitRate.toFixed(1)),
          hasToolCalls: Array.isArray(obj.tool_calls) && obj.tool_calls.length > 0,
        });
      }
    }

    const lastTurn = turns.length > 0 ? turns[turns.length - 1] : null;
    const { limit, label: modelLabel } = resolveModelMeta(latestModel);
    const contextTokens = lastTurn ? lastTurn.contextTokens : 0;
    const cacheReadTokens = lastTurn ? lastTurn.cacheReadTokens : 0;
    const uncachedInputTokens = lastTurn ? lastTurn.uncachedInputTokens : 0;
    const outputTokens = lastTurn ? lastTurn.outputTokens : 0;
    const cacheHitRate = lastTurn ? lastTurn.cacheHitRate : 0;
    const contextPercent = limit > 0 ? Number(((contextTokens / limit) * 100).toFixed(2)) : 0;

    const totalCumulativePrompt = sumInputTokens + sumCacheReadTokens;
    const cumulativeCacheHitRate = totalCumulativePrompt > 0
      ? Number(((sumCacheReadTokens / totalCumulativePrompt) * 100).toFixed(1))
      : 0;

    const data = {
      id: convId,
      title,
      model: latestModel,
      modelLabel,
      runState: 'RUN_STATE_IDLE',
      contextTokens,
      contextLimit: limit,
      contextPercent,
      cacheReadTokens,
      uncachedInputTokens,
      outputTokens,
      cacheHitRate,
      cumulativeCacheHitRate,
      sumInputTokens,
      sumCacheReadTokens,
      sumOutputTokens,
      totalTurns: turns.length,
      updatedAt: Math.round(mtimeMs || st.mtimeMs),
      recentTurns: turns.slice(-25).reverse(),
    };

    parseCache.set(convId, {
      size: st.size,
      mtimeMs: st.mtimeMs,
      customLimit: state.customContextLimit,
      data,
    });
    return data;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Active Conversation Discovery (Viewers + Language Server + Brain Directory)
// ---------------------------------------------------------------------------
const visibleViewers = new Map(); // viewerId -> { conversationId, at }
let lsConversationsCache = { at: 0, list: [] };

async function fetchLsConversations() {
  const now = Date.now();
  if (now - lsConversationsCache.at < 1200 && lsConversationsCache.list.length > 0) {
    return lsConversationsCache.list;
  }
  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!lsAddr || !csrf) return [];

  try {
    const res = await fetch(`http://${lsAddr}/product.v1.ConversationService/ListConversations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: JSON.stringify({ pageSize: 15, includeArchived: false }),
      signal: AbortSignal.timeout(900),
    });
    if (!res.ok) return lsConversationsCache.list;
    const json = await res.json();
    const list = Array.isArray(json.conversations) ? json.conversations : [];
    lsConversationsCache = { at: now, list };
    return list;
  } catch {
    return lsConversationsCache.list;
  }
}

function getConversationLogPath(convId) {
  if (!convId || !ID_RE.test(convId)) return null;
  const convDir = join(BRAIN_DIR, convId);
  const compactLog = join(convDir, '.system_generated', 'logs', 'transcript.jsonl');
  const fullLog = join(convDir, '.system_generated', 'logs', 'transcript_full.jsonl');
  if (existsSync(compactLog)) return compactLog;
  if (existsSync(fullLog)) return fullLog;
  return null;
}

function scanLocalConversations() {
  if (!existsSync(BRAIN_DIR)) return [];
  const entries = [];
  for (const name of readdirSync(BRAIN_DIR)) {
    if (!ID_RE.test(name)) continue;
    const logPath = getConversationLogPath(name);
    if (!logPath) continue;
    try {
      const st = statSync(logPath);
      entries.push({ id: name, logPath, mtimeMs: st.mtimeMs });
    } catch {}
  }
  entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return entries;
}

function activeViewerConversationId() {
  const now = Date.now();
  for (const [id, v] of visibleViewers) {
    if (now - v.at > 3500) visibleViewers.delete(id);
  }
  let latestId = '';
  let latestAt = 0;
  for (const v of visibleViewers.values()) {
    if (v.at >= latestAt && ID_RE.test(v.conversationId)) {
      latestAt = v.at;
      latestId = v.conversationId;
    }
  }
  return latestId;
}

export async function buildDashboardSnapshot(requestedConvId = '') {
  const localEntries = scanLocalConversations();
  const lsList = await fetchLsConversations();
  const lsMetaMap = new Map();
  for (const c of lsList) {
    if (c?.id) lsMetaMap.set(c.id, c);
  }

  const summaries = [];
  for (const entry of localEntries) {
    const parsed = parseConversationTranscript(entry.id, entry.logPath, entry.mtimeMs);
    if (!parsed) continue;
    const lsMeta = lsMetaMap.get(entry.id);
    const officialTitle = lsMeta?.annotations?.title || lsMeta?.state?.summary || parsed.title;
    const runState = lsMeta?.state?.runState || parsed.runState || 'RUN_STATE_IDLE';
    summaries.push({
      ...parsed,
      title: officialTitle,
      runState,
    });
  }

  // Determine active conversation ID
  let activeId = '';
  if (state.followMode === 'pinned' && state.pinnedConversationId && getConversationLogPath(state.pinnedConversationId)) {
    activeId = state.pinnedConversationId;
  }
  if (!activeId && requestedConvId && getConversationLogPath(requestedConvId)) {
    activeId = requestedConvId;
  }
  if (!activeId) {
    const selectedId = currentSelection()?.conversationId;
    if (selectedId) activeId = selectedId;
  }
  if (!activeId) {
    const viewerConv = activeViewerConversationId();
    if (viewerConv && getConversationLogPath(viewerConv)) activeId = viewerConv;
  }
  if (!activeId) {
    const running = summaries.find((s) => s.runState === 'RUN_STATE_RUNNING');
    if (running) activeId = running.id;
  }
  if (!activeId && summaries.length > 0) {
    activeId = summaries[0].id;
  }

  let activeConversation = summaries.find((s) => s.id === activeId) || null;
  if (!activeConversation && activeId) {
    const logPath = getConversationLogPath(activeId);
    if (logPath) {
      activeConversation = parseConversationTranscript(activeId, logPath);
    }
  }
  const selection = currentSelection();
  if (state.followMode !== 'pinned' && !requestedConvId && selection?.conversationKnown && !selection.conversationId) activeConversation = null;

  return {
    activeConversation,
    usage: await readUsage(currentSelection()?.modelLabel, activeConversation?.model),
    conversations: summaries.map((s) => ({
      id: s.id,
      title: s.title,
      modelLabel: s.modelLabel,
      runState: s.runState,
      contextTokens: s.contextTokens,
      contextLimit: s.contextLimit,
      contextPercent: s.contextPercent,
      cacheHitRate: s.cacheHitRate,
      cumulativeCacheHitRate: s.cumulativeCacheHitRate,
      totalTurns: s.totalTurns,
      updatedAt: s.updatedAt,
    })),
  };
}

// ---------------------------------------------------------------------------
// Platform-specific native floating HUD process lifecycle
// ---------------------------------------------------------------------------
let hudServerPort = 0;
let hudChild = null;

function hudIsRunning() {
  return Boolean(hudChild?.pid && hudChild.exitCode === null && hudChild.signalCode === null && !hudChild.killed);
}

function stopHudHelper() {
  if (hudIsRunning()) hudChild.kill();
  hudChild = null;
}

function ensureHudHelper() {
  if (!state.hudVisible) {
    stopHudHelper();
    return false;
  }
  if (!hudServerPort) return false;

  if (!HUD_EXECUTABLE || !existsSync(HUD_EXECUTABLE)) return false;
  if (hudIsRunning()) return true;

  try {
    const apiUrl = `http://127.0.0.1:${hudServerPort}/api/hud-metrics`;
    const child = spawn(HUD_EXECUTABLE, ['--api-url', apiUrl, '--parent-pid', String(process.pid)], {
      stdio: 'ignore',
      detached: false,
      windowsHide: true,
    });
    hudChild = child;
    const clearChild = () => {
      if (hudChild === child) hudChild = null;
    };
    child.once('exit', clearChild);
    child.once('error', (error) => {
      clearChild();
      console.error(`HUD launch failed: ${error.message}`);
    });
    return Boolean(child.pid);
  } catch {
    return false;
  }
}

setInterval(() => {
  ensureHudHelper();
}, 2000).unref();

process.on('exit', () => stopHudHelper());
process.on('SIGTERM', () => { stopHudHelper(); process.exit(0); });
process.on('SIGINT', () => { stopHudHelper(); process.exit(0); });

// Local loopback HTTP server for the native HUD helper
const hudLoopbackServer = createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  if (req.method === 'GET' && url.pathname === '/api/hud-metrics') {
    const snap = await buildDashboardSnapshot();
    const activeId = snap.activeConversation?.id || '';
    const layout = readAntigravityLayoutAndTheme(activeId);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      hudVisible: state.hudVisible,
      hudLocked: state.hudLocked,
      alwaysOnTop: state.alwaysOnTop,
      compactMode: state.compactMode,
      positionPreset: state.positionPreset,
      offsetX: state.offsetX,
      offsetY: state.offsetY,
      opacity: state.opacity,
      layout,
      activeConversation: snap.activeConversation,
      usage: snap.usage,
    }));
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/hud-selection') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 4096) req.destroy();
    });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(body);
        if (typeof parsed.modelLabel === 'string' && parsed.modelLabel.length <= 180 && modelFamily(parsed.modelLabel)) {
          observedSelection = {
            modelLabel: parsed.modelLabel,
            conversationId: typeof parsed.conversationId === 'string' && ID_RE.test(parsed.conversationId) ? parsed.conversationId : '',
            conversationKnown: parsed.conversationKnown === true,
            at: Date.now(),
          };
        }
      } catch {}
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/hud-offset') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(body);
        if (Number.isFinite(parsed.offsetX)) state.offsetX = Math.round(parsed.offsetX);
        if (Number.isFinite(parsed.offsetY)) state.offsetY = Math.round(parsed.offsetY);
        if (typeof parsed.hudLocked === 'boolean') state.hudLocked = parsed.hudLocked;
        saveState();
      } catch {}
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
    return;
  }
  res.writeHead(404);
  res.end();
});

hudLoopbackServer.listen(0, '127.0.0.1', () => {
  const addr = hudLoopbackServer.address();
  hudServerPort = typeof addr === 'object' && addr ? addr.port : 0;
  if (!process.env.ANTIGRAVITY_SIDECAR_WEB_PORT) {
    console.log(JSON.stringify({ hudUrl: `http://127.0.0.1:${hudServerPort}/api/hud-metrics` }));
  }
  ensureHudHelper();
});

// ---------------------------------------------------------------------------
// SidecarApp Web UI & APIs
// ---------------------------------------------------------------------------
const app = new SidecarApp();

app.page('/', () => readFileSync(join(__dirname, 'index.html'), 'utf-8'));
app.page('/settings', () => readFileSync(join(__dirname, 'index.html'), 'utf-8'));
app.api('/styles.css', () => new Response(readFileSync(join(__dirname, 'styles.css'), 'utf-8'), { contentType: 'text/css' }), 'GET');
app.api('/app.js', () => new Response(readFileSync(join(__dirname, 'app.js'), 'utf-8'), { contentType: 'application/javascript' }), 'GET');

app.api('/api/viewer', (data) => {
  if (typeof data.viewerId !== 'string' || typeof data.visible !== 'boolean') {
    return { ok: false };
  }
  if (data.visible && typeof data.conversationId === 'string' && ID_RE.test(data.conversationId)) {
    visibleViewers.set(data.viewerId, { conversationId: data.conversationId, at: Date.now() });
  } else {
    visibleViewers.delete(data.viewerId);
  }
  return { ok: true };
}, 'POST');

app.api('/api/state', async (data) => {
  const currentConv = typeof data.currentConv === 'string' && ID_RE.test(data.currentConv) ? data.currentConv : '';
  if (currentConv && data.viewerId) {
    visibleViewers.set(String(data.viewerId), { conversationId: currentConv, at: Date.now() });
  }
  const snap = await buildDashboardSnapshot(currentConv);
  return {
    ok: true,
    state: {
      ...state,
      hudRunning: hudIsRunning(),
    },
    activeConversation: snap.activeConversation,
    conversations: snap.conversations,
    usage: snap.usage,
  };
}, 'GET');

app.api('/api/settings', async (data) => {
  if (typeof data.hudVisible === 'boolean') state.hudVisible = data.hudVisible;
  if (typeof data.hudLocked === 'boolean') state.hudLocked = data.hudLocked;
  if (typeof data.alwaysOnTop === 'boolean') state.alwaysOnTop = data.alwaysOnTop;
  if (typeof data.compactMode === 'boolean') state.compactMode = data.compactMode;
  if (typeof data.positionPreset === 'string' && ['bottom-input', 'bottom-left', 'bottom-right', 'top-center'].includes(data.positionPreset)) {
    state.positionPreset = data.positionPreset;
  }
  if (data.resetOffset === true) {
    state.offsetX = 0;
    state.offsetY = 0;
  }
  if (Number.isFinite(data.opacity)) {
    state.opacity = Math.max(0.35, Math.min(1, Number(data.opacity)));
  }
  if (data.followMode === 'auto' || data.followMode === 'pinned') {
    state.followMode = data.followMode;
  }
  if (typeof data.pinnedConversationId === 'string') {
    state.pinnedConversationId = data.pinnedConversationId;
  }
  if (Number.isFinite(data.customContextLimit) && data.customContextLimit >= 0) {
    state.customContextLimit = Number(data.customContextLimit);
  }
  saveState();
  ensureHudHelper();
  const snap = await buildDashboardSnapshot();
  return {
    ok: true,
    state: {
      ...state,
      hudRunning: hudIsRunning(),
    },
    activeConversation: snap.activeConversation,
    conversations: snap.conversations,
    usage: snap.usage,
  };
}, 'POST');

if (process.env.ANTIGRAVITY_SIDECAR_WEB_PORT) {
  await app.run();
}
