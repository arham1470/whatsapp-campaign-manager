(() => {
  const {
    $,
    escapeHtml,
    number,
    pct,
    formatDate,
    formatTime,
    successfulCount,
    deliveredCount,
    apiJson,
    showToast,
    sortConversationsByPriority,
    getConversationSummary,
    getConditionBadge,
    campaignRow,
    initShared,
  } = window.WAManager;

  const els = {
    heroActiveCount: $('heroActiveCount'),
    heroDeliveryRate: $('heroDeliveryRate'),
    dashCampaigns: $('dashCampaigns'),
    dashCampaignMeta: $('dashCampaignMeta'),
    dashContacts: $('dashContacts'),
    dashSent: $('dashSent'),
    dashSentMeta: $('dashSentMeta'),
    dashDelivered: $('dashDelivered'),
    dashDeliveryRate: $('dashDeliveryRate'),
    dashRead: $('dashRead'),
    dashReadRate: $('dashReadRate'),
    dashFailed: $('dashFailed'),
    dashFailureRate: $('dashFailureRate'),
    dashCampaignMeter: $('dashCampaignMeter'),
    dashContactsMeter: $('dashContactsMeter'),
    dashSentMeter: $('dashSentMeter'),
    dashDeliveredMeter: $('dashDeliveredMeter'),
    dashReadMeter: $('dashReadMeter'),
    dashFailedMeter: $('dashFailedMeter'),
    dashCampaignRatio: $('dashCampaignRatio'),
    dashContactsRatio: $('dashContactsRatio'),
    dashSentRatio: $('dashSentRatio'),
    dashDeliveredRatio: $('dashDeliveredRatio'),
    dashReadRatio: $('dashReadRatio'),
    dashFailedRatio: $('dashFailedRatio'),
    dashCampaignRing: $('dashCampaignRing'),
    dashContactsRing: $('dashContactsRing'),
    dashSentRing: $('dashSentRing'),
    dashDeliveredRing: $('dashDeliveredRing'),
    dashReadRing: $('dashReadRing'),
    dashFailedRing: $('dashFailedRing'),
    performanceChart: $('performanceChart'),
    performancePeriodChip: $('performancePeriodChip'),
    performanceLegend: $('performanceLegend'),
    healthBadge: $('healthBadge'),
    healthDonut: $('healthDonut'),
    healthLegend: $('healthLegend'),
    healthCompletionRate: $('healthCompletionRate'),
    healthActiveNow: $('healthActiveNow'),
    dashAiAlertBadge: $('dashAiAlertBadge'),
    dashAiSummaryBody: $('dashAiSummaryBody'),
    recentCampaignsBody: $('recentCampaignsBody'),
  };

  let campaigns = [];
  let aiConversations = [];
  const visibleSeries = new Set(['sent', 'delivered', 'read', 'failed']);
  let hoveredSeries = null;
  const mobileChartQuery = window.matchMedia('(max-width: 780px)');

  function getChartCampaignLimit() {
    return mobileChartQuery.matches ? 2 : 3;
  }

  function aggregateStats() {
    return campaigns.reduce(
      (total, campaign) => {
        const stats = campaign.stats || {};
        Object.keys(total).forEach((key) => {
          total[key] += Number(stats[key]) || 0;
        });
        return total;
      },
      { total: 0, pending: 0, sending: 0, sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0, completed: 0 }
    );
  }

  function applySeriesVisibility() {
    if (!els.performanceChart) return;
    els.performanceChart.querySelectorAll('.chart-bar[data-series]').forEach((bar) => {
      const series = bar.dataset.series;
      const isVisible = visibleSeries.has(series);
      bar.classList.toggle('is-series-hidden', !isVisible);
      bar.classList.toggle('is-series-dimmed', Boolean(hoveredSeries && hoveredSeries !== series && isVisible));
    });
  }

  function bindChartLegend() {
    if (!els.performanceLegend) return;
    els.performanceLegend.querySelectorAll('.chart-legend-item[data-series]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const series = btn.dataset.series;
        if (visibleSeries.has(series)) {
          if (visibleSeries.size === 1) return; // keep at least one series visible
          visibleSeries.delete(series);
        } else {
          visibleSeries.add(series);
        }
        const active = visibleSeries.has(series);
        btn.classList.toggle('is-off', !active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        renderPerformanceChart();
      });

      btn.addEventListener('mouseenter', () => {
        hoveredSeries = btn.dataset.series;
        applySeriesVisibility();
      });
      btn.addEventListener('mouseleave', () => {
        hoveredSeries = null;
        applySeriesVisibility();
      });
    });
  }

  function renderPerformanceChart() {
    const limit = getChartCampaignLimit();
    if (els.performancePeriodChip) {
      els.performancePeriodChip.textContent = `Last ${limit} campaigns`;
    }
    const recent = campaigns.slice(0, limit).reverse();
    if (!recent.length) {
      els.performanceChart.innerHTML = '<div class="chart-empty">Performance appears after you create a campaign.</div>';
      return;
    }

    const activeSeriesValues = recent.flatMap((c) => {
      const vals = [];
      if (visibleSeries.has('sent')) vals.push(successfulCount(c.stats));
      if (visibleSeries.has('delivered')) vals.push(deliveredCount(c.stats));
      if (visibleSeries.has('read')) vals.push(c.stats.read || 0);
      if (visibleSeries.has('failed')) vals.push(c.stats.failed || 0);
      return vals;
    });

    const rawMax = Math.max(1, ...activeSeriesValues);
    const step = Math.max(1, Math.ceil(rawMax / 4));
    const max = step * 4;
    const ticks = [max, step * 3, step * 2, step, 0];

    const gridHtml = `<div class="chart-grid" aria-hidden="true">${ticks
      .map((val) => `<div class="chart-grid-line"><span>${number(val)}</span></div>`)
      .join('')}</div>`;

    const barsHtml = `<div class="chart-groups" data-count="${recent.length}">${recent
      .map((c) => {
        const sent = successfulCount(c.stats);
        const delivered = deliveredCount(c.stats);
        const read = c.stats.read || 0;
        const failed = c.stats.failed || 0;
        const bars = [
          ['sent', 'Sent', sent],
          ['delivered', 'Delivered', delivered],
          ['read', 'Read', read],
          ['failed', 'Failed', failed],
        ];
        const deliveryRate = pct(delivered, sent);
        const dateStr = formatDate(c.createdAt, true);
        const tooltip = `<div class="chart-tooltip" role="tooltip"><strong>${escapeHtml(c.name)}</strong><span class="chart-tooltip-sub">${escapeHtml(dateStr)} · ${deliveryRate} delivered</span><div class="chart-tooltip-list">${bars
          .map(
            ([kind, label, value]) =>
              `<div class="chart-tooltip-row"><i class="legend-${kind}"></i><span>${label}</span><b>${number(value)}</b></div>`
          )
          .join('')}</div></div>`;
        return `<div class="chart-group" tabindex="0">${tooltip}<div class="chart-bars">${bars
          .map(([kind, label, value]) => {
            const isVisible = visibleSeries.has(kind);
            const isZero = value <= 0;
            const heightPct = isVisible && !isZero ? Math.max(5, (value / max) * 100) : 0;
            const classes = [
              'chart-bar',
              `bar-${kind}`,
              isZero ? 'is-zero' : '',
              isVisible ? '' : 'is-series-hidden',
            ]
              .filter(Boolean)
              .join(' ');
            return `<i class="${classes}" data-series="${kind}" data-value="${number(value)}" style="height:${heightPct}%" aria-label="${escapeHtml(c.name)} ${label}: ${value}"></i>`;
          })
          .join('')}</div><span class="chart-label">${escapeHtml(c.name)}</span></div>`;
      })
      .join('')}</div>`;

    els.performanceChart.innerHTML = `${gridHtml}${barsHtml}`;
    applySeriesVisibility();
  }

  function setHealthFocus(status, counts, total) {
    const donut = els.healthDonut.querySelector('.donut');
    if (!donut) return;
    const centerStrong = donut.querySelector('.donut-center strong');
    const centerSpan = donut.querySelector('.donut-center span');

    donut.querySelectorAll('.donut-segment').forEach((seg) => {
      const match = status && seg.dataset.status === status;
      seg.classList.toggle('is-highlighted', Boolean(match));
      seg.classList.toggle('is-dimmed', Boolean(status && !match));
    });

    els.healthLegend.querySelectorAll('.health-row').forEach((row) => {
      row.classList.toggle('is-active', Boolean(status && row.dataset.status === status));
    });

    if (centerStrong && centerSpan) {
      if (status && counts[status] !== undefined) {
        centerStrong.textContent = number(counts[status]);
        centerSpan.textContent = `${status} (${pct(counts[status], total)})`;
      } else {
        centerStrong.textContent = number(total);
        centerSpan.textContent = total === 1 ? 'campaign' : 'campaigns';
      }
    }
  }

  function renderHealth() {
    const palette = {
      completed: { solid: '#10b981', light: '#34d399', dark: '#059669' },
      running: { solid: '#2563eb', light: '#60a5fa', dark: '#1d4ed8' },
      paused: { solid: '#f59e0b', light: '#fbbf24', dark: '#d97706' },
      draft: { solid: '#94a3b8', light: '#cbd5e1', dark: '#64748b' },
      stopped: { solid: '#f43f5e', light: '#fb7185', dark: '#e11d48' },
    };
    const counts = campaigns.reduce((map, c) => {
      map[c.status] = (map[c.status] || 0) + 1;
      return map;
    }, {});
    const total = campaigns.length;
    const completedCount = counts.completed || 0;
    const runningCount = counts.running || 0;
    const stoppedCount = counts.stopped || 0;
    const completionPct = pct(completedCount, total);

    if (els.healthCompletionRate) els.healthCompletionRate.textContent = completionPct;
    if (els.healthActiveNow) els.healthActiveNow.textContent = number(runningCount);
    if (els.healthBadge) {
      if (!total) {
        els.healthBadge.textContent = 'No data';
        els.healthBadge.className = 'health-pill';
      } else if (runningCount > 0) {
        els.healthBadge.textContent = `${number(runningCount)} active`;
        els.healthBadge.className = 'health-pill is-running';
      } else if (stoppedCount > completedCount) {
        els.healthBadge.textContent = 'Needs review';
        els.healthBadge.className = 'health-pill is-warn';
      } else {
        els.healthBadge.textContent = 'Healthy';
        els.healthBadge.className = 'health-pill is-healthy';
      }
    }

    const radius = 64;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;
    const entries = Object.entries(counts);
    const gap = entries.length > 1 ? 6 : 0;

    const gradDefs = Object.entries(palette)
      .map(
        ([status, c]) =>
          `<linearGradient id="health-grad-${status}" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="${c.light}"/><stop offset="100%" stop-color="${c.dark}"/></linearGradient>`
      )
      .join('');

    const segments = total
      ? entries
          .map(([status, count]) => {
            const segLen = (count / total) * circumference;
            const drawLen = Math.max(4, segLen - gap);
            const dashOffset = -offset;
            offset += segLen;
            const stroke = palette[status] ? `url(#health-grad-${status})` : '#64748b';
            return `<circle class="donut-segment" cx="88" cy="88" r="${radius}" fill="none" stroke="${stroke}" stroke-width="15" stroke-dasharray="${drawLen} ${circumference - drawLen}" stroke-dashoffset="${dashOffset}" stroke-linecap="round" data-status="${escapeHtml(status)}" />`;
          })
          .join('')
      : '';

    const donut = els.healthDonut.querySelector('.donut');
    donut.style.background = 'none';
    donut.innerHTML = `<svg class="donut-svg" viewBox="0 0 176 176" aria-hidden="true"><defs>${gradDefs}</defs><circle class="donut-orbit" cx="88" cy="88" r="78" fill="none" stroke="rgba(15, 31, 25, 0.08)" stroke-width="1.25" stroke-dasharray="2 6" /><circle class="donut-track" cx="88" cy="88" r="${radius}" fill="none" stroke="#eef3f1" stroke-width="15" />${segments}</svg><div class="donut-center"><strong>${number(total)}</strong><span>${total === 1 ? 'campaign' : 'campaigns'}</span></div>`;

    els.healthLegend.innerHTML = total
      ? entries
          .map(([status, count]) => {
            const share = Math.round((count / total) * 100);
            const color = (palette[status] && palette[status].solid) || '#64748b';
            return `<div class="health-row" data-status="${escapeHtml(status)}" tabindex="0"><div class="health-row-main"><i style="background:${color}"></i><span>${escapeHtml(status)}</span><strong>${number(count)}</strong><em>${share}%</em></div><div class="health-bar-track"><div class="health-bar-fill" style="width:${share}%;background:${color}"></div></div></div>`;
          })
          .join('')
      : '<span class="health-empty">No campaign data yet</span>';

    donut.querySelectorAll('.donut-segment').forEach((seg) => {
      seg.addEventListener('mouseenter', () => setHealthFocus(seg.dataset.status, counts, total));
      seg.addEventListener('mouseleave', () => setHealthFocus(null, counts, total));
    });

    els.healthLegend.querySelectorAll('.health-row').forEach((row) => {
      row.addEventListener('mouseenter', () => setHealthFocus(row.dataset.status, counts, total));
      row.addEventListener('mouseleave', () => setHealthFocus(null, counts, total));
      row.addEventListener('focus', () => setHealthFocus(row.dataset.status, counts, total));
      row.addEventListener('blur', () => setHealthFocus(null, counts, total));
    });
  }

  function renderRecentCampaigns() {
    els.recentCampaignsBody.innerHTML = campaigns.length
      ? campaigns.slice(0, 5).map((c) => campaignRow(c, true)).join('')
      : '<tr class="empty-row"><td colspan="7">No campaigns yet. Create one to see activity here.</td></tr>';
  }

  function renderAiSummary() {
    if (!els.dashAiSummaryBody) return;
    const needsCount = aiConversations.filter((c) => c.needsHuman).length;
    if (els.dashAiAlertBadge) {
      els.dashAiAlertBadge.textContent = `${needsCount} need human`;
      els.dashAiAlertBadge.hidden = needsCount === 0;
    }

    const topLeads = sortConversationsByPriority(aiConversations).slice(0, 8);
    if (!topLeads.length) {
      els.dashAiSummaryBody.innerHTML =
        '<tr class="empty-row"><td colspan="6">No AI WhatsApp chats yet. Incoming student messages and bot replies will show here.</td></tr>';
      return;
    }

    els.dashAiSummaryBody.innerHTML = topLeads
      .map((c) => {
        const msgCount = (c.messages || []).length;
        const summaryText = getConversationSummary(c);
        const replyText = c.lastAiReplyAt ? formatTime(c.lastAiReplyAt) : 'Waiting';
        const openHref = `/ai?tab=inbox&chat=${encodeURIComponent(c.chatId)}`;
        const resolveBtn = c.needsHuman
          ? `<button class="btn btn-primary btn-sm" type="button" data-dash-resolve="${escapeHtml(c.chatId)}">Mark handled</button>`
          : '';
        return `
          <tr>
            <td>
              <div><strong>${escapeHtml(c.name || c.phone || c.chatId)}</strong></div>
              <div class="subtle" style="font-size:0.78rem;">+${escapeHtml(c.phone || '')}</div>
            </td>
            <td>${escapeHtml(c.interestedCourse || 'General')}</td>
            <td style="max-width:300px;">
              <div style="font-size:0.84rem;color:var(--text-2);line-height:1.4;">${escapeHtml(summaryText)}</div>
              <div class="subtle" style="font-size:0.73rem;margin-top:2px;">${msgCount} message${msgCount === 1 ? '' : 's'}</div>
            </td>
            <td>
              <div>${escapeHtml(replyText)}</div>
              <div class="subtle" style="font-size:0.73rem;">Active ${formatTime(c.lastMessageAt)}</div>
            </td>
            <td>${getConditionBadge(c)}</td>
            <td class="actions-col">
              <div class="library-item-actions" style="justify-content:flex-end;">
                ${resolveBtn}
                <a class="table-action" href="${openHref}"><span>Open chat</span></a>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function renderDashboard() {
    const totals = aggregateStats();
    const sent = successfulCount(totals);
    const delivered = deliveredCount(totals);
    const activeCount = campaigns.filter((c) => c.status === 'running').length;
    const deliveryRateText = pct(delivered, sent);

    if (els.heroActiveCount) els.heroActiveCount.textContent = number(activeCount);
    if (els.heroDeliveryRate) els.heroDeliveryRate.textContent = deliveryRateText;

    els.dashCampaigns.textContent = number(campaigns.length);
    els.dashCampaignMeta.textContent = campaigns.length
      ? `${activeCount} currently running`
      : 'No campaigns yet';
    els.dashContacts.textContent = number(totals.total);
    els.dashSent.textContent = number(sent);
    els.dashSentMeta.textContent = `${number(totals.completed)} processed`;
    els.dashDelivered.textContent = number(delivered);
    els.dashDeliveryRate.textContent = `${deliveryRateText} delivery rate`;
    els.dashRead.textContent = number(totals.read);
    els.dashReadRate.textContent = `${pct(totals.read, delivered)} read rate`;
    els.dashFailed.textContent = number(totals.failed);
    els.dashFailureRate.textContent = `${pct(totals.failed, totals.completed)} failure rate`;

    const RING_CIRCUMFERENCE = 2 * Math.PI * 19;
    const setGauge = (meterEl, ringEl, ratioEl, part, whole) => {
      const exactRatio = whole > 0 ? Math.min(100, Math.max(0, Math.round((part / whole) * 100))) : 0;
      const meterRatio = whole > 0 ? Math.min(100, Math.max(part > 0 ? 6 : 0, exactRatio)) : 0;
      if (meterEl) meterEl.style.width = `${meterRatio}%`;
      if (ringEl) {
        const visualRatio = whole > 0 && part > 0 ? Math.max(4, exactRatio) : exactRatio;
        ringEl.style.strokeDasharray = `${RING_CIRCUMFERENCE.toFixed(2)}`;
        ringEl.style.strokeDashoffset = `${(RING_CIRCUMFERENCE * (1 - visualRatio / 100)).toFixed(2)}`;
      }
      if (ratioEl) ratioEl.textContent = `${exactRatio}%`;
    };

    const completedCampaigns = campaigns.filter((c) => c.status === 'completed' || c.status === 'running').length;
    setGauge(els.dashCampaignMeter, els.dashCampaignRing, els.dashCampaignRatio, completedCampaigns, campaigns.length);
    setGauge(els.dashContactsMeter, els.dashContactsRing, els.dashContactsRatio, totals.completed, totals.total);
    setGauge(els.dashSentMeter, els.dashSentRing, els.dashSentRatio, sent, totals.total);
    setGauge(els.dashDeliveredMeter, els.dashDeliveredRing, els.dashDeliveredRatio, delivered, sent);
    setGauge(els.dashReadMeter, els.dashReadRing, els.dashReadRatio, totals.read, delivered);
    setGauge(els.dashFailedMeter, els.dashFailedRing, els.dashFailedRatio, totals.failed, totals.completed);

    renderPerformanceChart();
    renderHealth();
    renderRecentCampaigns();
  }

  async function loadCampaigns() {
    const data = await apiJson('/api/campaigns');
    campaigns = data.campaigns || [];
    renderDashboard();
  }

  async function loadAiConversations() {
    const data = await apiJson('/api/ai/conversations');
    aiConversations = data.conversations || [];
    renderAiSummary();
  }

  if (els.dashAiSummaryBody) {
    els.dashAiSummaryBody.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-dash-resolve]');
      if (!btn) return;
      const chatId = btn.dataset.dashResolve;
      btn.disabled = true;
      try {
        const res = await apiJson(`/api/ai/conversations/${encodeURIComponent(chatId)}/resolve`, {
          method: 'POST',
        });
        const idx = aiConversations.findIndex((c) => c.chatId === chatId);
        if (idx >= 0) aiConversations[idx] = res.conversation;
        renderAiSummary();
        showToast('Marked as handled.');
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
      }
    });
  }

  (async function init() {
    bindChartLegend();
    if (mobileChartQuery.addEventListener) {
      mobileChartQuery.addEventListener('change', () => renderPerformanceChart());
    } else if (mobileChartQuery.addListener) {
      mobileChartQuery.addListener(() => renderPerformanceChart());
    }
    renderDashboard();
    renderAiSummary();
    els.recentCampaignsBody.innerHTML = '<tr class="empty-row"><td colspan="7">Loading campaigns…</td></tr>';

    await initShared({
      onCampaign(payload) {
        const index = campaigns.findIndex((c) => c.id === payload.campaignId);
        if (index >= 0) campaigns[index] = payload.summary;
        else campaigns.unshift(payload.summary);
        renderDashboard();
      },
      onCampaignDeleted() {
        loadCampaigns().catch((err) => showToast(err.message, 'error'));
      },
      onAiConversation(payload) {
        if (!payload?.conversation) return;
        const idx = aiConversations.findIndex((c) => c.chatId === payload.conversation.chatId);
        if (idx >= 0) aiConversations[idx] = payload.conversation;
        else aiConversations.unshift(payload.conversation);
        renderAiSummary();
      },
    });

    try {
      await Promise.all([loadCampaigns(), loadAiConversations()]);
    } catch (err) {
      showToast(`Could not load dashboard data: ${err.message}`, 'error');
    }
  })();
})();
