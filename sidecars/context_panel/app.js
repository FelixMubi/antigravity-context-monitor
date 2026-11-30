(function () {
  const viewerId = 'v_' + Math.random().toString(36).slice(2, 10);
  const sidecar = window.sidecar || {
    conversationId: new URLSearchParams(window.location.search).get('conversationId') || '',
    fetch: (url, opts) => fetch(url, opts),
  };

  const els = {
    runDot: document.getElementById('run-dot'),
    convTitle: document.getElementById('conv-title'),
    modelBadge: document.getElementById('model-badge'),
    ctxPct: document.getElementById('ctx-pct'),
    ctxTokens: document.getElementById('ctx-tokens'),
    ctxBar: document.getElementById('ctx-bar'),
    ctxSub: document.getElementById('ctx-sub'),
    cachePct: document.getElementById('cache-pct'),
    cacheTokens: document.getElementById('cache-tokens'),
    cacheBar: document.getElementById('cache-bar'),
    cacheSub: document.getElementById('cache-sub'),
    toggleHud: document.getElementById('toggle-hud'),
    toggleLocked: document.getElementById('toggle-locked'),
    presetSelect: document.getElementById('preset-select'),
    btnResetOffset: document.getElementById('btn-reset-offset'),
    toggleCompact: document.getElementById('toggle-compact'),
    toggleTopmost: document.getElementById('toggle-topmost'),
    followSelect: document.getElementById('follow-select'),
    conversationCount: document.getElementById('conversation-count'),
    conversationsTbody: document.getElementById('conversations-tbody'),
    quotaTitle: document.getElementById('quota-title'),
    quotaModel: document.getElementById('quota-model'),
    quotaStatus: document.getElementById('quota-status'),
    quotaBuckets: document.getElementById('quota-buckets'),
  };

  function fmtTokens(n) {
    const num = Number(n || 0);
    if (num >= 1_000_000) {
      return (num / 1_000_000).toFixed(num % 1_000_000 === 0 ? 0 : 2) + 'M';
    }
    if (num >= 1_000) {
      return (num / 1_000).toFixed(num >= 100_000 ? 0 : 1) + 'k';
    }
    return String(num);
  }

  function escapeHtml(value) {
    const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return String(value ?? '').replace(/[&<>"']/g, (character) => entities[character]);
  }

  function hitLevel(rate) {
    return rate >= 70 ? 'high' : rate >= 35 ? 'mid' : 'low';
  }

  function renderUsage(usage) {
    els.quotaTitle.textContent = usage?.groupLabel ? `${usage.groupLabel} 剩余额度` : '剩余额度';
    els.quotaModel.textContent = usage?.selectedModel || '等待模型选择';
    els.quotaStatus.textContent = usage?.stale ? '上次读取的额度，正在重试' : usage?.available ? '跟随当前所选模型' : '额度暂不可用';
    els.quotaBuckets.innerHTML = (usage?.buckets || []).map((bucket) => {
      const percent = bucket.remainingPercent;
      const known = typeof percent === 'number' && Number.isFinite(percent) && !bucket.disabled;
      const level = known ? percent < 10 ? 'low' : percent < 25 ? 'mid' : 'high' : '';
      const label = bucket.window === 'weekly' ? '每周剩余' : bucket.window === '5h' ? '5 小时剩余' : bucket.label;
      const reset = bucket.resetAt ? new Date(bucket.resetAt) : null;
      const resetText = bucket.disabled ? '该额度当前不可用' : reset && Number.isFinite(reset.getTime())
        ? `${reset.toLocaleString('zh-CN', { hour12: false })} 重置` : known && percent >= 100 ? '额度充足' : '暂无重置时间';
      return `<div class="quota-bucket">
        <div class="metric-header"><span class="metric-label">${escapeHtml(label)}</span><strong class="hit-${level}">${known ? `${Math.round(percent)}%` : '—'}</strong></div>
        <div class="progress-track"><div class="progress-fill cache-fill ${level}" style="width:${known ? Math.max(0, Math.min(100, percent)) : 0}%"></div></div>
        <div class="metric-sub">${escapeHtml(resetText)}</div>
      </div>`;
    }).join('');
  }

  async function reportVisibility() {
    if (!sidecar.conversationId) return;
    try {
      await sidecar.fetch('/api/viewer', {
        method: 'POST',
        body: JSON.stringify({
          viewerId,
          conversationId: sidecar.conversationId,
          visible: document.visibilityState === 'visible',
        }),
      });
    } catch {}
  }

  async function updateSettings(patch) {
    try {
      const res = await sidecar.fetch('/api/settings', {
        method: 'POST',
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        const data = await res.json();
        render(data);
      }
    } catch {}
  }

  let isUpdatingControls = false;

  function render(data) {
    if (!data || !data.ok) return;
    const st = data.state || {};
    const conv = data.activeConversation;
    const list = Array.isArray(data.conversations) ? data.conversations : [];
    renderUsage(data.usage);

    isUpdatingControls = true;
    els.toggleHud.checked = Boolean(st.hudVisible);
    if (els.toggleLocked) els.toggleLocked.checked = Boolean(st.hudLocked);
    els.toggleCompact.checked = Boolean(st.compactMode);
    els.toggleTopmost.checked = Boolean(st.alwaysOnTop);
    if (st.positionPreset) {
      els.presetSelect.value = st.positionPreset;
    }

    // Populate follow selector
    const currentVal = st.followMode === 'pinned' && st.pinnedConversationId ? st.pinnedConversationId : 'auto';
    const existingOpts = new Set();
    let htmlOpts = '<option value="auto">自动跟随当前活跃对话（推荐）</option>';
    for (const item of list) {
      existingOpts.add(item.id);
      const shortTitle = (item.title || item.id).slice(0, 32);
      htmlOpts += `<option value="${escapeHtml(item.id)}">固定：${escapeHtml(shortTitle)} (${fmtTokens(item.contextTokens)} · 缓存命中率 ${Number(item.cacheHitRate || 0).toFixed(1)}%)</option>`;
    }
    if (els.followSelect.innerHTML !== htmlOpts) {
      els.followSelect.innerHTML = htmlOpts;
    }
    els.followSelect.value = existingOpts.has(currentVal) ? currentVal : 'auto';
    isUpdatingControls = false;

    els.conversationCount.textContent = `共 ${list.length} 个会话`;
    els.conversationsTbody.innerHTML = list.length === 0
      ? '<tr><td colspan="4" class="empty-cell">暂无会话用量记录</td></tr>'
      : list.map((item) => {
        const hasUsage = Number(item.totalTurns) > 0;
        const contextPct = Number(item.contextPercent || 0);
        const latestRate = Number(item.cacheHitRate || 0);
        const cumulativeRate = Number(item.cumulativeCacheHitRate || 0);
        const contextClass = contextPct >= 80 ? 'danger' : contextPct >= 50 ? 'warning' : '';
        const latest = hasUsage ? `<span class="badge-hit ${hitLevel(latestRate)}">${latestRate.toFixed(1)}%</span>` : '—';
        const cumulative = hasUsage ? `<span class="badge-hit ${hitLevel(cumulativeRate)}">${cumulativeRate.toFixed(1)}%</span>` : '—';
        const context = hasUsage
          ? `<strong>${Number(item.contextTokens).toLocaleString()} / ${Number(item.contextLimit).toLocaleString()}</strong>
             <div class="conversation-context ${contextClass}">${contextPct.toFixed(1)}%</div>`
          : '<span class="conversation-meta">暂无用量记录</span>';
        return `<tr>
          <th scope="row" class="conversation-name">
            <div class="conversation-title">${escapeHtml(item.title || item.id)}</div>
            <div class="conversation-meta">${escapeHtml(item.modelLabel || '未知模型')}</div>
          </th>
          <td data-label="上下文占用">${context}</td>
          <td data-label="最近一轮缓存命中率">${latest}</td>
          <td data-label="累计缓存命中率">${cumulative}${hasUsage ? `<div class="conversation-meta">${Number(item.totalTurns)} 轮调用</div>` : ''}</td>
        </tr>`;
      }).join('');

    if (!conv) {
      els.runDot.className = 'dot';
      els.convTitle.textContent = '暂无活跃对话数据';
      els.modelBadge.textContent = '--';
      els.ctxPct.textContent = '—';
      els.ctxPct.className = 'metric-pct';
      els.ctxTokens.textContent = '—';
      els.ctxTokens.className = 'metric-main';
      els.ctxBar.style.width = '0%';
      els.ctxBar.className = 'progress-fill ctx-fill';
      els.ctxSub.textContent = '暂无上下文记录';
      els.cachePct.textContent = '—';
      els.cachePct.className = 'metric-pct';
      els.cacheTokens.textContent = '—';
      els.cacheTokens.className = 'metric-main';
      els.cacheBar.style.width = '0%';
      els.cacheSub.textContent = '暂无缓存命中率记录';
      return;
    }

    els.runDot.className = conv.runState === 'RUN_STATE_RUNNING' ? 'dot running' : 'dot';
    els.convTitle.textContent = `${conv.title} (${conv.id.slice(0, 8)})`;
    els.modelBadge.textContent = conv.modelLabel || conv.model || 'Unknown';

    const ctxPct = Number(conv.contextPercent || 0);
    const contextLevel = ctxPct >= 80 ? 'danger' : ctxPct >= 50 ? 'warning' : '';
    els.ctxPct.textContent = `${ctxPct.toFixed(1)}%`;
    els.ctxPct.className = `metric-pct context-${contextLevel}`;
    els.ctxTokens.textContent = `${fmtTokens(conv.contextTokens)} / ${fmtTokens(conv.contextLimit)}`;
    els.ctxTokens.className = `metric-main context-${contextLevel}`;
    els.ctxBar.style.width = `${Math.min(100, Math.max(0, ctxPct))}%`;
    els.ctxBar.className = `progress-fill ctx-fill ${contextLevel}`;
    els.ctxSub.textContent = `本轮新增输入 ${fmtTokens(conv.uncachedInputTokens)} · 本轮输出 ${fmtTokens(conv.outputTokens)}`;

    const hitPct = Number(conv.cacheHitRate || 0);
    const level = hitLevel(hitPct);
    els.cachePct.textContent = `${hitPct.toFixed(1)}%`;
    els.cachePct.className = `metric-pct hit-${level}`;
    els.cacheTokens.textContent = `${fmtTokens(conv.cacheReadTokens)} 命中`;
    els.cacheTokens.className = `metric-main hit-${level}`;
    els.cacheBar.style.width = `${Math.min(100, Math.max(0, hitPct))}%`;
    els.cacheBar.className = `progress-fill cache-fill ${level}`;
    els.cacheSub.textContent = `全会话累计缓存命中率 ${Number(conv.cumulativeCacheHitRate || 0).toFixed(1)}% · 共 ${conv.totalTurns} 轮调用`;
  }

  els.toggleHud.addEventListener('change', () => {
    if (!isUpdatingControls) updateSettings({ hudVisible: els.toggleHud.checked });
  });
  if (els.toggleLocked) {
    els.toggleLocked.addEventListener('change', () => {
      if (!isUpdatingControls) updateSettings({ hudLocked: els.toggleLocked.checked });
    });
  }
  els.toggleCompact.addEventListener('change', () => {
    if (!isUpdatingControls) updateSettings({ compactMode: els.toggleCompact.checked });
  });
  els.toggleTopmost.addEventListener('change', () => {
    if (!isUpdatingControls) updateSettings({ alwaysOnTop: els.toggleTopmost.checked });
  });
  els.presetSelect.addEventListener('change', () => {
    if (!isUpdatingControls) updateSettings({ positionPreset: els.presetSelect.value, resetOffset: true });
  });
  els.btnResetOffset.addEventListener('click', () => {
    updateSettings({ resetOffset: true });
  });
  els.followSelect.addEventListener('change', () => {
    if (isUpdatingControls) return;
    const val = els.followSelect.value;
    if (val === 'auto') {
      updateSettings({ followMode: 'auto', pinnedConversationId: '' });
    } else {
      updateSettings({ followMode: 'pinned', pinnedConversationId: val });
    }
  });

  async function poll() {
    try {
      const qs = sidecar.conversationId
        ? `?currentConv=${encodeURIComponent(sidecar.conversationId)}&viewerId=${encodeURIComponent(viewerId)}`
        : '';
      const res = await sidecar.fetch(`/api/state${qs}`, { method: 'GET' });
      if (res.ok) {
        const data = await res.json();
        render(data);
      }
    } catch {}
  }

  document.addEventListener('visibilitychange', reportVisibility);
  window.addEventListener('beforeunload', () => {
    if (!sidecar.conversationId) return;
    sidecar.fetch('/api/viewer', {
      method: 'POST',
      body: JSON.stringify({ viewerId, conversationId: sidecar.conversationId, visible: false }),
    }).catch(() => {});
  });

  reportVisibility();
  poll();
  setInterval(poll, 1200);
})();
