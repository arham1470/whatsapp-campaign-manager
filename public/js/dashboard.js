(() => {
  const {
    $,
    escapeHtml,
    number,
    pct,
    successfulCount,
    deliveredCount,
    apiJson,
    showToast,
    campaignRow,
    initShared,
  } = window.WAManager;

  const els = {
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
    healthDonut: $('healthDonut'),
    healthLegend: $('healthLegend'),
    recentCampaignsBody: $('recentCampaignsBody'),
  };

  let campaigns = [];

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

  function renderPerformanceChart() {
    const recent = campaigns.slice(0, 8).reverse();
    if (!recent.length) {
      els.performanceChart.innerHTML = '<div class="chart-empty">Performance appears after you create a campaign.</div>';
      return;
    }

    const rawMax = Math.max(
      1,
      ...recent.flatMap((c) => [successfulCount(c.stats), deliveredCount(c.stats), c.stats.read || 0, c.stats.failed || 0])
    );
    const step = Math.max(1, Math.ceil(rawMax / 4));
    const max = step * 4;
    const ticks = [max, step * 3, step * 2, step, 0];

    const gridHtml = `<div class="chart-grid" aria-hidden="true">${ticks
      .map((val) => `<div class="chart-grid-line"><span>${number(val)}</span></div>`)
      .join('')}</div>`;

    const barsHtml = `<div class="chart-groups">${recent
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
        const tooltip = `<div class="chart-tooltip" role="tooltip"><strong>${escapeHtml(c.name)}</strong><div class="chart-tooltip-list">${bars
          .map(
            ([kind, label, value]) =>
              `<div class="chart-tooltip-row"><i class="legend-${kind}"></i><span>${label}</span><b>${number(value)}</b></div>`
          )
          .join('')}</div></div>`;
        return `<div class="chart-group" tabindex="0">${tooltip}<div class="chart-bars">${bars
          .map(
            ([kind, label, value]) =>
              `<i class="chart-bar bar-${kind}" style="height:${value > 0 ? Math.max(3, (value / max) * 100) : 0}%" aria-label="${escapeHtml(c.name)} ${label}: ${value}"></i>`
          )
          .join('')}</div><span class="chart-label">${escapeHtml(c.name)}</span></div>`;
      })
      .join('')}</div>`;

    els.performanceChart.innerHTML = `${gridHtml}${barsHtml}`;
  }

  function renderHealth() {
    const colors = { completed: '#16a34a', running: '#087a5b', paused: '#f59e0b', draft: '#94a3b8', stopped: '#dc2626' };
    const counts = campaigns.reduce((map, c) => {
      map[c.status] = (map[c.status] || 0) + 1;
      return map;
    }, {});
    const total = campaigns.length;
    const radius = 60;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;
    const entries = Object.entries(counts);
    const gap = entries.length > 1 ? 3.5 : 0;

    const segments = total
      ? entries
          .map(([status, count]) => {
            const segLen = (count / total) * circumference;
            const drawLen = Math.max(1.5, segLen - gap);
            const dashOffset = -offset;
            offset += segLen;
            return `<circle class="donut-segment" cx="80" cy="80" r="${radius}" fill="none" stroke="${colors[status] || '#64748b'}" stroke-width="16" stroke-dasharray="${drawLen} ${circumference - drawLen}" stroke-dashoffset="${dashOffset}" stroke-linecap="butt" data-status="${escapeHtml(status)}" />`;
          })
          .join('')
      : '';

    const donut = els.healthDonut.querySelector('.donut');
    donut.style.background = 'none';
    donut.innerHTML = `<svg class="donut-svg" viewBox="0 0 160 160" aria-hidden="true"><circle class="donut-track" cx="80" cy="80" r="${radius}" fill="none" stroke="#eef3f1" stroke-width="16" />${segments}</svg><div class="donut-center"><strong>${number(total)}</strong><span>${total === 1 ? 'campaign' : 'campaigns'}</span></div>`;

    els.healthLegend.innerHTML = total
      ? entries
          .map(
            ([status, count]) =>
              `<div class="health-row" data-status="${escapeHtml(status)}"><i style="background:${colors[status] || '#64748b'}"></i><span>${escapeHtml(status)}</span><strong>${number(count)}</strong><em>${pct(count, total)}</em></div>`
          )
          .join('')
      : '<span class="health-empty">No campaign data yet</span>';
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
    els.dashCampaigns.textContent = number(campaigns.length);
    els.dashCampaignMeta.textContent = campaigns.length
      ? `${campaigns.filter((c) => c.status === 'running').length} currently running`
      : 'No campaigns yet';
    els.dashContacts.textContent = number(totals.total);
    els.dashSent.textContent = number(sent);
    els.dashSentMeta.textContent = `${number(totals.completed)} processed`;
    els.dashDelivered.textContent = number(delivered);
    els.dashDeliveryRate.textContent = `${pct(delivered, sent)} delivery rate`;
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
