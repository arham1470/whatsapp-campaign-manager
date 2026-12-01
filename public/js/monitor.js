(() => {
  const {
    state,
    $,
    escapeHtml,
    number,
    formatDate,
    formatTime,
    badge,
    apiJson,
    showToast,
    askConfirmation,
    initShared,
  } = window.WAManager;

  const els = {
    campaignSelect: $('campaignSelect'),
    emptyState: $('emptyState'),
    campaignDetail: $('campaignDetail'),
    detailTitle: $('detailTitle'),
    detailStatusBadge: $('detailStatusBadge'),
    detailDelay: $('detailDelay'),
    detailDates: $('detailDates'),
    startBtn: $('startBtn'),
    pauseBtn: $('pauseBtn'),
    stopBtn: $('stopBtn'),
    exportBtn: $('exportBtn'),
    deleteBtn: $('deleteBtn'),
    progressFill: $('progressFill'),
    progressText: $('progressText'),
    progressPercent: $('progressPercent'),
    remainingText: $('remainingText'),
    statTotal: $('statTotal'),
    statPending: $('statPending'),
    statSent: $('statSent'),
    statDelivered: $('statDelivered'),
    statRead: $('statRead'),
    statFailed: $('statFailed'),
    detailPhoto: $('detailPhoto'),
    detailTemplateText: $('detailTemplateText'),
    searchInput: $('searchInput'),
    statusFilter: $('statusFilter'),
    trackingBody: $('trackingBody'),
  };

  let campaigns = [];
  let selectedCampaignId = new URLSearchParams(window.location.search).get('campaign');
  let selectedCampaign = null;

  function syncUrlCampaign(id) {
    if (!id) return;
    const url = new URL(window.location.href);
    url.searchParams.set('campaign', id);
    window.history.replaceState(null, '', url.toString());
  }

  function renderDetailControls() {
    const c = selectedCampaign;
    if (!c) return;
    const running = c.status === 'running';
    const hasPending = c.stats.pending > 0;
    const ready = state.whatsapp.status === 'ready';
    els.startBtn.disabled = running || !hasPending || !ready;
    const startLabel = els.startBtn.querySelector('span');
    if (startLabel) startLabel.textContent = c.status === 'paused' ? 'Resume' : 'Start';
    els.pauseBtn.disabled = !running;
    els.stopBtn.disabled = ['completed', 'stopped'].includes(c.status);
    els.deleteBtn.disabled = running;
  }

  function renderTrackingRows() {
    const c = selectedCampaign;
    if (!c) return;
    const query = els.searchInput.value.trim().toLowerCase();
    const filter = els.statusFilter.value;
    const rows = c.recipients.filter(
      (r) => (filter === 'all' || r.status === filter) && (!query || `${r.phone} ${r.name || ''}`.toLowerCase().includes(query))
    );
    els.trackingBody.innerHTML = rows.length
      ? rows
          .map(
            (r) =>
              `<tr><td class="mono">+${escapeHtml(r.phone)}</td><td>${escapeHtml(r.name || '—')}</td><td>${badge(r.status)}</td><td class="mono">${formatTime(r.sentAt)}</td><td class="mono">${formatTime(r.deliveredAt)}</td><td class="mono">${formatTime(r.readAt)}</td><td class="notes-cell">${escapeHtml(r.error || '—')}</td></tr>`
          )
          .join('')
      : '<tr class="empty-row"><td colspan="7">No recipients match these filters.</td></tr>';
  }

  function renderCampaignDetail() {
    const c = selectedCampaign;
    if (!c) return;
    els.detailTitle.textContent = c.name;
    els.detailStatusBadge.textContent = c.status;
    els.detailStatusBadge.className = `badge badge-${c.status}`;
    els.detailDelay.textContent = `${c.minDelaySec}–${c.maxDelaySec}s delay`;
    els.detailDates.textContent = `Created ${formatDate(c.createdAt)}${c.startedAt ? ` · Started ${formatTime(c.startedAt)}` : ''}`;
    els.exportBtn.href = `/api/campaigns/${c.id}/export`;

    const total = c.stats.total || 0;
    const processed = c.stats.completed || 0;
    const progress = total ? Math.round((processed / total) * 100) : 0;
    els.progressFill.style.width = `${progress}%`;
    els.progressText.textContent = `${number(processed)} of ${number(total)} processed`;
    els.progressPercent.textContent = `${progress}% complete`;
    els.remainingText.textContent = `${number(Math.max(0, total - processed))} remaining`;

    els.statTotal.textContent = number(total);
    els.statPending.textContent = number(c.stats.pending);
    els.statSent.textContent = number(c.stats.sent);
    els.statDelivered.textContent = number(c.stats.delivered);
    els.statRead.textContent = number(c.stats.read);
    els.statFailed.textContent = number(c.stats.failed);

    if (c.media?.url) {
      els.detailPhoto.src = c.media.url;
      els.detailPhoto.hidden = false;
    } else {
      els.detailPhoto.hidden = true;
      els.detailPhoto.removeAttribute('src');
    }

    els.detailTemplateText.textContent = c.template || '(Photo only, no caption)';
    renderDetailControls();
    renderTrackingRows();
  }

  async function loadCampaignDetail(id) {
    if (!id) return;
    selectedCampaignId = id;
    selectedCampaign = await apiJson(`/api/campaigns/${id}`);
    els.campaignSelect.value = id;
    syncUrlCampaign(id);
    renderCampaignDetail();
  }

  async function loadCampaigns(preferId = null) {
    const data = await apiJson('/api/campaigns');
    campaigns = data.campaigns || [];
    els.campaignSelect.innerHTML = campaigns
      .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)} · ${escapeHtml(c.status)}</option>`)
      .join('');

    if (!campaigns.length) {
      selectedCampaignId = null;
      selectedCampaign = null;
      els.emptyState.hidden = false;
      els.campaignDetail.hidden = true;
      return;
    }

    const target = [preferId, selectedCampaignId, campaigns[0].id].find(
      (id) => id && campaigns.some((c) => c.id === id)
    );
    selectedCampaignId = target;
    els.campaignSelect.value = target;
    els.emptyState.hidden = true;
    els.campaignDetail.hidden = false;
    await loadCampaignDetail(target);
  }

  async function campaignAction(action) {
    if (!selectedCampaignId) return;
    try {
      await apiJson(`/api/campaigns/${selectedCampaignId}/${action}`, { method: 'POST' });
      await loadCampaignDetail(selectedCampaignId);
      showToast(action === 'pause' ? 'Campaign paused.' : action === 'stop' ? 'Campaign stopped.' : 'Campaign started.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  els.searchInput.addEventListener('input', renderTrackingRows);
  els.statusFilter.addEventListener('change', renderTrackingRows);
  els.campaignSelect.addEventListener('change', () => {
    loadCampaignDetail(els.campaignSelect.value).catch((err) => showToast(err.message, 'error'));
  });

  els.startBtn.addEventListener('click', () => campaignAction('start'));
  els.pauseBtn.addEventListener('click', () => campaignAction('pause'));
  els.stopBtn.addEventListener('click', () => {
    askConfirmation({
      title: 'Stop this campaign?',
      message: 'All remaining pending recipients will be marked as skipped. This cannot be resumed.',
      confirmLabel: 'Stop campaign',
      onConfirm: () => campaignAction('stop'),
    });
  });
  els.deleteBtn.addEventListener('click', () => {
    askConfirmation({
      title: 'Delete this campaign?',
      message: 'The campaign and its complete tracking history will be permanently removed.',
      confirmLabel: 'Delete campaign',
      onConfirm: async () => {
        try {
          await apiJson(`/api/campaigns/${selectedCampaignId}`, { method: 'DELETE' });
          await loadCampaigns();
          showToast('Campaign deleted.');
        } catch (err) {
          showToast(err.message, 'error');
        }
      },
    });
  });

  (async function init() {
    await initShared({
      onStatus() {
        renderDetailControls();
      },
      async onCampaign(payload) {
        const index = campaigns.findIndex((c) => c.id === payload.campaignId);
        if (index >= 0) campaigns[index] = payload.summary;
        else campaigns.unshift(payload.summary);

        const option = Array.from(els.campaignSelect.options).find((item) => item.value === payload.campaignId);
        if (option) {
          option.textContent = `${payload.summary.name} · ${payload.summary.status}`;
        } else {
          const item = document.createElement('option');
          item.value = payload.campaignId;
          item.textContent = `${payload.summary.name} · ${payload.summary.status}`;
          els.campaignSelect.prepend(item);
        }

        if (selectedCampaignId === payload.campaignId) {
          await loadCampaignDetail(payload.campaignId);
        }
      },
      onCampaignDeleted() {
        loadCampaigns().catch((err) => showToast(err.message, 'error'));
      },
    });

    try {
      await loadCampaigns();
    } catch (err) {
      showToast(`Could not load campaign tracking: ${err.message}`, 'error');
    }
  })();
})();
