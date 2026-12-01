(() => {
  const {
    $,
    apiJson,
    showToast,
    campaignRow,
    initShared,
  } = window.WAManager;

  const els = {
    historySearch: $('historySearch'),
    historyStatusFilter: $('historyStatusFilter'),
    historyBody: $('historyBody'),
  };

  let campaigns = [];

  function renderHistory() {
    const query = els.historySearch.value.trim().toLowerCase();
    const status = els.historyStatusFilter.value;
    const filtered = campaigns.filter(
      (c) => (!query || c.name.toLowerCase().includes(query)) && (status === 'all' || c.status === status)
    );
    els.historyBody.innerHTML = filtered.length
      ? filtered.map((c) => campaignRow(c)).join('')
      : '<tr class="empty-row"><td colspan="7">No campaigns match your search.</td></tr>';
  }

  async function loadCampaigns() {
    const data = await apiJson('/api/campaigns');
    campaigns = data.campaigns || [];
    renderHistory();
  }

  els.historySearch.addEventListener('input', renderHistory);
  els.historyStatusFilter.addEventListener('change', renderHistory);

  (async function init() {
    els.historyBody.innerHTML = '<tr class="empty-row"><td colspan="7">Loading campaigns…</td></tr>';

    await initShared({
      onCampaign(payload) {
        const index = campaigns.findIndex((c) => c.id === payload.campaignId);
        if (index >= 0) campaigns[index] = payload.summary;
        else campaigns.unshift(payload.summary);
        renderHistory();
      },
      onCampaignDeleted() {
        loadCampaigns().catch((err) => showToast(err.message, 'error'));
      },
    });

    try {
      await loadCampaigns();
    } catch (err) {
      showToast(`Could not load campaign history: ${err.message}`, 'error');
    }
  })();
})();
