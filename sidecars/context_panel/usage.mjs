const SERVICE = 'exa.language_server_pb.LanguageServerService';

export function modelFamily(model) {
  const value = String(model || '').toLowerCase();
  if (/gemini|orchestrator/.test(value)) return 'gemini';
  if (/claude|gpt|sonnet|opus/.test(value)) return 'claude-gpt';
  return '';
}

export async function requestLanguageServer(method, body = {}) {
  const address = process.env.ANTIGRAVITY_LS_ADDRESS;
  const token = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!address || !token) return null;
  const response = await fetch(`http://${address}/${SERVICE}/${method}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-antigravity-csrf-token': token,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new Error(`Language server returned ${response.status}`);
  return response.json();
}

export async function readLastSelectedModel() {
  const address = process.env.ANTIGRAVITY_LS_ADDRESS;
  const token = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!address || !token) return '';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1500);
  let reader;
  try {
    const response = await fetch(`http://${address}/${SERVICE}/JetboxSubscribeToState`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/connect+json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': token,
      },
      body: Buffer.from([0, 0, 0, 0, 2, 123, 125]),
      signal: controller.signal,
    });
    if (!response.ok) return '';
    reader = response.body.getReader();
    let data = Buffer.alloc(0);
    while (data.length < 512 * 1024) {
      const { done, value } = await reader.read();
      if (done) break;
      data = Buffer.concat([data, value]);
      while (data.length >= 5) {
        const size = data.readUInt32BE(1);
        if (size > 512 * 1024 || data[0] !== 0) return '';
        if (data.length < size + 5) break;
        const frame = JSON.parse(data.subarray(5, size + 5).toString('utf8'));
        if (frame.appState) return String(frame.appState.lastSelectedAgentModel || '');
        data = data.subarray(size + 5);
      }
    }
    return '';
  } finally {
    clearTimeout(timeout);
    await reader?.cancel().catch(() => {});
    controller.abort();
  }
}

export function normalizeQuotaGroups(payload) {
  const groups = payload?.response?.groups;
  if (!Array.isArray(groups)) return [];
  return groups.map((group) => ({
    family: modelFamily(group.displayName),
    label: String(group.displayName || ''),
    buckets: (Array.isArray(group.buckets) ? group.buckets : []).map((bucket) => {
      const fraction = bucket.remainingFraction;
      const remainingPercent = typeof fraction === 'number' && Number.isFinite(fraction)
        ? Math.max(0, Math.min(100, fraction * 100)) : null;
      const reset = typeof bucket.resetTime === 'string' ? Date.parse(bucket.resetTime) : NaN;
      return {
        id: String(bucket.bucketId || ''),
        window: String(bucket.window || ''),
        label: String(bucket.displayName || ''),
        remainingPercent,
        resetAt: Number.isFinite(reset) ? new Date(reset).toISOString() : null,
        disabled: bucket.disabled === true,
      };
    }),
  }));
}

export function createUsageMonitor({ request = requestLanguageServer, readSelection = readLastSelectedModel, now = Date.now } = {}) {
  let groups = [];
  let models = [];
  let updatedAt = 0;
  let quotaAttemptAt = -Infinity;
  let modelReadAt = -Infinity;
  let selection = '';
  let stale = false;
  let quotaPending;
  let selectionPending;

  async function refreshQuota() {
    if (quotaPending) return quotaPending;
    if (now() - quotaAttemptAt < (stale ? 10000 : 60000)) return;
    quotaAttemptAt = now();
    quotaPending = (async () => {
      try {
        const [quota, config] = await Promise.all([
          request('RetrieveUserQuotaSummary'),
          request('GetCascadeModelConfigData').catch(() => null),
        ]);
        const normalized = normalizeQuotaGroups(quota);
        if (normalized.length === 0) throw new Error('Quota summary unavailable');
        groups = normalized;
        if (Array.isArray(config?.clientModelConfigs)) models = config.clientModelConfigs;
        updatedAt = now();
        stale = false;
      } catch {
        stale = true;
      }
    })().finally(() => { quotaPending = undefined; });
    return quotaPending;
  }

  async function refreshSelection() {
    if (selectionPending) return selectionPending;
    if (now() - modelReadAt < 1000) return;
    modelReadAt = now();
    selectionPending = readSelection().then((value) => { selection = value; })
      .catch(() => { selection = ''; })
      .finally(() => { selectionPending = undefined; });
    return selectionPending;
  }

  return async function readUsage(observedModel = '', transcriptModel = '') {
    await Promise.all([refreshQuota(), observedModel ? undefined : refreshSelection()]);
    const selected = models.find((model) => model.modelOrAlias?.model === selection || model.modelId === selection);
    const selectedLabel = selected?.label || (modelFamily(selection) ? selection : '');
    const model = observedModel || selectedLabel || transcriptModel;
    const family = modelFamily(model);
    const group = groups.find((item) => item.family === family);
    return {
      available: Boolean(group),
      family,
      groupLabel: family === 'gemini' ? 'Gemini' : family === 'claude-gpt' ? 'Claude/GPT' : '',
      selectedModel: model,
      selectionSource: observedModel ? 'model-selector' : selectedLabel ? 'last-selected' : 'transcript',
      buckets: group?.buckets || [],
      updatedAt: updatedAt ? new Date(updatedAt).toISOString() : null,
      stale: stale && Boolean(updatedAt),
    };
  };
}
