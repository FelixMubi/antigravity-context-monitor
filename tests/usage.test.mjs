import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createUsageMonitor, modelFamily, normalizeQuotaGroups, readLastSelectedModel } from '../sidecars/context_panel/usage.mjs';

const quota = {
  response: {
    groups: [
      { displayName: 'Gemini Models', buckets: [
        { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.61, resetTime: '2026-12-03T07:15:16Z' },
        { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.83 },
      ] },
      { displayName: 'Claude and GPT models', buckets: [
        { bucketId: '3p-weekly', window: 'weekly', remainingFraction: 0.5 },
        { bucketId: '3p-5h', window: '5h', remainingFraction: 1 },
      ] },
    ],
  },
};
const configs = { clientModelConfigs: [
  { label: 'Gemini 4 Carbon Medium', modelOrAlias: { model: 'MODEL_PLACEHOLDER_M437' } },
  { label: 'Claude Sonnet 5.5 Medium', modelOrAlias: { model: 'MODEL_PLACEHOLDER_M440' } },
] };

test('the selected model reader handles fragmented Connect frames after an initial settings frame', async () => {
  function frame(value) {
    const body = Buffer.from(JSON.stringify(value));
    const header = Buffer.alloc(5);
    header.writeUInt32BE(body.length, 1);
    return Buffer.concat([header, body]);
  }
  const server = createServer((req, res) => {
    assert.equal(req.url, '/exa.language_server_pb.LanguageServerService/JetboxSubscribeToState');
    assert.equal(req.headers['content-type'], 'application/connect+json');
    assert.equal(req.headers['x-antigravity-csrf-token'], 'fixture-token');
    const data = Buffer.concat([frame({ userConfig: {} }), frame({ appState: { lastSelectedAgentModel: 'MODEL_PLACEHOLDER_M440' } })]);
    res.write(data.subarray(0, 3));
    res.write(data.subarray(3, 27));
    res.end(data.subarray(27));
  });
  const savedAddress = process.env.ANTIGRAVITY_LS_ADDRESS;
  const savedToken = process.env.ANTIGRAVITY_CSRF_TOKEN;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    process.env.ANTIGRAVITY_LS_ADDRESS = `127.0.0.1:${server.address().port}`;
    process.env.ANTIGRAVITY_CSRF_TOKEN = 'fixture-token';
    assert.equal(await readLastSelectedModel(), 'MODEL_PLACEHOLDER_M440');
  } finally {
    if (savedAddress === undefined) delete process.env.ANTIGRAVITY_LS_ADDRESS;
    else process.env.ANTIGRAVITY_LS_ADDRESS = savedAddress;
    if (savedToken === undefined) delete process.env.ANTIGRAVITY_CSRF_TOKEN;
    else process.env.ANTIGRAVITY_CSRF_TOKEN = savedToken;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('model families include Gemini, Claude, GPT and orchestrator labels', () => {
  for (const model of ['Gemini 4 Carbon Medium', 'gemini-4-carbon-medium', 'Orchestrator Gemini Neon']) assert.equal(modelFamily(model), 'gemini');
  for (const model of ['Claude Sonnet 5.5', 'MODEL_CLAUDE_OPUS', 'GPT-OSS 120B (Medium)']) assert.equal(modelFamily(model), 'claude-gpt');
  assert.equal(modelFamily('Unknown model'), '');
});

test('quota parsing distinguishes zero, unavailable, disabled and complete remaining limits', () => {
  const groups = normalizeQuotaGroups({ response: { groups: [{ displayName: 'Gemini Models', buckets: [
    { remainingFraction: 0 }, { remainingFraction: 1 }, {}, { remainingFraction: '0.5' },
    { remainingFraction: 0.3, disabled: true }, { remainingFraction: 2, resetTime: 'invalid' },
  ] }] } });
  assert.deepEqual(groups[0].buckets.map((bucket) => bucket.remainingPercent), [0, 100, null, null, 30, 100]);
  assert.equal(groups[0].buckets[4].disabled, true);
  assert.equal(groups[0].buckets[5].resetAt, null);
  assert.deepEqual(normalizeQuotaGroups(null), []);
});

test('quota follows the selected model before a new turn and returns one group', async () => {
  let clock = 1000;
  let selected = 'MODEL_PLACEHOLDER_M437';
  let quotaCalls = 0;
  const readUsage = createUsageMonitor({
    now: () => clock,
    readSelection: async () => selected,
    request: async (method) => {
      if (method === 'RetrieveUserQuotaSummary') { quotaCalls++; return quota; }
      return configs;
    },
  });
  const initial = await Promise.all([readUsage('', 'claude-sonnet'), readUsage('', 'claude-sonnet')]);
  assert.equal(quotaCalls, 1);
  assert.equal(initial[0].selectedModel, 'Gemini 4 Carbon Medium');
  assert.equal(initial[1].family, 'gemini');
  assert.deepEqual(initial[0].buckets.map((bucket) => Math.round(bucket.remainingPercent)), [61, 83]);
  const observedClaude = await readUsage('Claude Opus 5.5 Medium', 'gemini-4-carbon-medium');
  assert.equal(observedClaude.family, 'claude-gpt');
  assert.equal(observedClaude.selectionSource, 'model-selector');
  assert.deepEqual(observedClaude.buckets.map((bucket) => bucket.remainingPercent), [50, 100]);
  selected = 'MODEL_PLACEHOLDER_M440';
  clock += 1100;
  const changed = await readUsage('', 'gemini-4-carbon-medium');
  assert.equal(changed.selectedModel, 'Claude Sonnet 5.5 Medium');
  assert.equal(changed.family, 'claude-gpt');
  assert.equal(quotaCalls, 1);
});

test('quota failures retain a dated stale value and recover without inventing percentages', async () => {
  let clock = 1000;
  let fail = false;
  const readUsage = createUsageMonitor({
    now: () => clock, readSelection: async () => '',
    request: async (method) => {
      if (fail) throw new Error('unavailable');
      return method === 'RetrieveUserQuotaSummary' ? quota : configs;
    },
  });
  assert.equal((await readUsage('Gemini 4 Carbon Medium')).stale, false);
  clock += 60001;
  fail = true;
  const stale = await readUsage('Gemini 4 Carbon Medium');
  assert.equal(stale.stale, true);
  assert.equal(stale.updatedAt, new Date(1000).toISOString());
  assert.equal(Math.round(stale.buckets[0].remainingPercent), 61);
  clock += 10001;
  fail = false;
  assert.equal((await readUsage('Gemini 4 Carbon Medium')).stale, false);
  const missing = createUsageMonitor({ request: async () => null, readSelection: async () => '' });
  const result = await missing('Claude Sonnet');
  assert.equal(result.available, false);
  assert.deepEqual(result.buckets, []);
});

async function dashboard(initial) {
  const elements = new Map();
  let data = initial;
  let poll;
  const getElementById = (id) => {
    if (!elements.has(id)) elements.set(id, { textContent: '', innerHTML: '', className: '', style: {}, addEventListener() {} });
    return elements.get(id);
  };
  runInNewContext(readFileSync(new URL('../sidecars/context_panel/app.js', import.meta.url), 'utf8'), {
    document: { getElementById, visibilityState: 'visible', addEventListener() {} },
    window: { sidecar: { conversationId: '', fetch: async () => ({ ok: true, json: async () => data }) }, addEventListener() {} },
    setInterval(callback) { poll = callback; }, URLSearchParams,
  });
  await new Promise((resolve) => setImmediate(resolve));
  return { elements, async render(next) { data = next; await poll(); } };
}

test('dashboard lists conversations, escapes model names, and colors cache and context thresholds', async () => {
  const conversation = {
    id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', title: '<script>unsafe</script>', modelLabel: 'gemini-4-carbon-medium-long-name',
    totalTurns: 35, contextTokens: 80000, contextLimit: 100000, contextPercent: 80, cacheHitRate: 20, cumulativeCacheHitRate: 55,
  };
  const data = { ok: true, state: {}, activeConversation: conversation, conversations: [conversation] };
  const ui = await dashboard(data);
  const cell = (id) => ui.elements.get(id);
  assert.equal(cell('conversation-count').textContent, '共 1 个会话');
  assert.match(cell('conversations-tbody').innerHTML, /&lt;script&gt;unsafe&lt;\/script&gt;/);
  assert.match(cell('conversations-tbody').innerHTML, /gemini-4-carbon-medium-long-name/);
  assert.match(cell('conversations-tbody').innerHTML, /badge-hit low/);
  assert.match(cell('conversations-tbody').innerHTML, /badge-hit mid/);
  assert.match(cell('ctx-bar').className, /danger/);
  assert.match(cell('cache-pct').className, /hit-low/);
  for (const [cacheHitRate, expected] of [[34.9, 'low'], [35, 'mid'], [69.9, 'mid'], [70, 'high']]) {
    await ui.render({ ...data, activeConversation: { ...conversation, cacheHitRate } });
    assert.match(cell('cache-pct').className, new RegExp(`hit-${expected}`));
  }
  await ui.render({ ...data, activeConversation: { ...conversation, contextPercent: 50 } });
  assert.match(cell('ctx-bar').className, /warning/);
  await ui.render({ ...data, activeConversation: null });
  assert.equal(cell('ctx-pct').textContent, '—');
  assert.equal(cell('cache-pct').textContent, '—');
  assert.match(cell('conversations-tbody').innerHTML, /gemini-4-carbon-medium-long-name/);
});

test('dashboard shows only current-model quota, reset times and unavailable states', async () => {
  const groups = normalizeQuotaGroups(quota);
  const ui = await dashboard({ ok: true, state: {}, conversations: [], usage: {
    available: true, groupLabel: 'Gemini', selectedModel: 'Gemini 4 Carbon Medium', buckets: groups[0].buckets,
  } });
  const cell = (id) => ui.elements.get(id);
  assert.equal(cell('quota-title').textContent, 'Gemini 剩余额度');
  assert.match(cell('quota-buckets').innerHTML, /61%/);
  assert.match(cell('quota-buckets').innerHTML, /83%/);
  assert.match(cell('quota-buckets').innerHTML, /重置/);
  await ui.render({ ok: true, state: {}, conversations: [], usage: {
    available: true, groupLabel: 'Claude/GPT', selectedModel: 'Claude Sonnet 5.5 Medium', buckets: groups[1].buckets,
  } });
  assert.equal(cell('quota-title').textContent, 'Claude/GPT 剩余额度');
  assert.match(cell('quota-buckets').innerHTML, /50%/);
  assert.doesNotMatch(cell('quota-buckets').innerHTML, /61%|83%/);
  await ui.render({ ok: true, state: {}, conversations: [], usage: { available: false } });
  assert.equal(cell('quota-status').textContent, '额度暂不可用');
  assert.equal(cell('quota-buckets').innerHTML, '');
});
