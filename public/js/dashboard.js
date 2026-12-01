(() => {
  const {
    $,
    escapeHtml,
    number,
    pct,
    formatDate,
    successfulCount,
    deliveredCount,
    apiJson,
    showToast,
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
    performanceChart: $('performanceChart'),
    performanceLegend: $('performanceLegend'),
    healthDonut: $('healthDonut'),
    healthLegend: $('healthLegend'),
    recentCampaignsBody: $('recentCampaignsBody'),
  };

  let campaigns = [];
  const visibleSeries = new Set(['sent', 'delivered', 'read', 'failed']);
  let hoveredSeries = null;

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
    const recent = campaigns.slice(0, 8).reverse();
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
    const colors = {
      completed: '#10b981',
      running: '#2563eb',
      paused: '#f59e0b',
      draft: '#94a3b8',
      stopped: '#f43f5e',
    };
    const counts = campaigns.reduce((map, c) => {
      map[c.status] = (map[c.status] || 0) + 1;
      return map;
    }, {});
    const total = campaigns.length;
    const radius = 62;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;
    const entries = Object.entries(counts);
    const gap = entries.length > 1 ? 4 : 0;

    const segments = total
      ? entries
          .map(([status, count]) => {
            const segLen = (count / total) * circumference;
            const drawLen = Math.max(2, segLen - gap);
            const dashOffset = -offset;
            offset += segLen;
            return `<circle class="donut-segment" cx="84" cy="84" r="${radius}" fill="none" stroke="${colors[status] || '#64748b'}" stroke-width="16" stroke-dasharray="${drawLen} ${circumference - drawLen}" stroke-dashoffset="${dashOffset}" stroke-linecap="butt" data-status="${escapeHtml(status)}" />`;
          })
          .join('')
      : '';

    const donut = els.healthDonut.querySelector('.donut');
    donut.style.background = 'none';
    donut.innerHTML = `<svg class="donut-svg" viewBox="0 0 168 168" aria-hidden="true"><circle class="donut-track" cx="84" cy="84" r="${radius}" fill="none" stroke="#eef3f1" stroke-width="16" />${segments}</svg><div class="donut-center"><strong>${number(total)}</strong><span>${total === 1 ? 'campaign' : 'campaigns'}</span></div>`;

    els.healthLegend.innerHTML = total
      ? entries
          .map(([status, count]) => {
            const share = Math.round((count / total) * 100);
            const color = colors[status] || '#64748b';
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

    renderPerformanceChart();
    renderHealth();
    renderRecentCampaigns();
  }

  async function loadCampaigns() {
    const data = await apiJson('/api/campaigns');
    campaigns = data.campaigns || [];
    renderDashboard();
  }

  (async function init() {
    bindChartLegend();
    renderDashboard();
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
    });

    try {
      await loadCampaigns();
    } catch (err) {
      showToast(`Could not load campaigns: ${err.message}`, 'error');
    }
  })();
})();
