(() => {
  const $ = (id) => document.getElementById(id);

  function formatCompact(num) {
    const n = Number(num) || 0;
    if (n >= 1000) {
      return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
    }
    return new Intl.NumberFormat().format(n);
  }

  function updateWhatsAppStatus(snapshot) {
    const chip = $('waStatusChip');
    const text = $('waStatusText');
    const pillText = $('heroPillText');
    if (!chip || !text) return;

    const status = snapshot?.status || 'initializing';
    if (status === 'ready') {
      chip.className = 'wa-status-chip is-ready';
      const label = snapshot.account?.pushname ? `Connected · ${snapshot.account.pushname}` : 'WhatsApp connected';
      text.textContent = label;
      if (pillText) pillText.textContent = 'WhatsApp connected · Live delivery & read receipts';
    } else if (status === 'qr') {
      chip.className = 'wa-status-chip is-pending';
      text.textContent = 'Scan QR in dashboard';
      if (pillText) pillText.textContent = 'Ready to link · Open dashboard to scan QR code';
    } else if (status === 'authenticated' || status === 'initializing') {
      chip.className = 'wa-status-chip is-pending';
      text.textContent = 'Connecting session';
    } else {
      chip.className = 'wa-status-chip';
      text.textContent = 'Session offline';
    }
  }

  function updateWorkspaceStats(campaigns) {
    if (!Array.isArray(campaigns) || campaigns.length === 0) return;

    let totalContacts = 0;
    let totalSent = 0;
    let totalDelivered = 0;
    let totalRead = 0;

    for (const c of campaigns) {
      const s = c.stats || {};
      totalContacts += Number(s.total) || 0;
      totalSent += (Number(s.sent) || 0) + (Number(s.delivered) || 0) + (Number(s.read) || 0);
      totalDelivered += (Number(s.delivered) || 0) + (Number(s.read) || 0);
      totalRead += Number(s.read) || 0;
    }

    const deliveryPct = totalSent > 0 ? Math.round((totalDelivered / totalSent) * 100) : 0;
    const readPct = totalDelivered > 0 ? ((totalRead / totalDelivered) * 100).toFixed(1) : '0.0';

    const activeCampaign = campaigns.find((c) => c.status === 'running') || campaigns[0];

    const statContacts = $('statContacts');
    const statSent = $('statSent');
    const statRate = $('statRate');
    const floatDelivered = $('floatDelivered');
    const floatCampaign = $('floatCampaign');
    const floatCampaignLabel = $('floatCampaignLabel');
    const floatReadRate = $('floatReadRate');

    if (statContacts) statContacts.textContent = formatCompact(totalContacts);
    if (statSent) statSent.textContent = formatCompact(totalSent);
    if (statRate) statRate.textContent = `${deliveryPct}%`;

    if (floatDelivered) {
      floatDelivered.textContent = `${new Intl.NumberFormat().format(totalDelivered)} ${totalDelivered === 1 ? 'message' : 'messages'}`;
    }
    if (floatCampaign && activeCampaign?.name) {
      floatCampaign.textContent = activeCampaign.name;
    }
    if (floatCampaignLabel && activeCampaign) {
      floatCampaignLabel.textContent = activeCampaign.status === 'running' ? 'Active campaign' : 'Latest campaign';
    }
    if (floatReadRate) {
      floatReadRate.textContent = `${readPct}%`;
    }
  }

  function bindInfoModals() {
    const openTriggers = document.querySelectorAll('[data-modal-open]');
    const closeTriggers = document.querySelectorAll('[data-modal-close]');
    const backdrops = document.querySelectorAll('.info-backdrop');

    const closeAll = () => {
      backdrops.forEach((el) => {
        el.hidden = true;
      });
    };

    openTriggers.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        closeAll();
        const target = $(btn.dataset.modalOpen);
        if (target) {
          target.hidden = false;
          const closeBtn = target.querySelector('[data-modal-close]');
          if (closeBtn) closeBtn.focus();
        }
      });
    });

    closeTriggers.forEach((btn) => {
      btn.addEventListener('click', closeAll);
    });

    backdrops.forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeAll();
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeAll();
    });
  }

  async function loadTelemetry() {
    try {
      const [statusRes, campaignsRes] = await Promise.all([
        fetch('/api/status').then((r) => (r.ok ? r.json() : null)),
        fetch('/api/campaigns').then((r) => (r.ok ? r.json() : null)),
      ]);
      if (statusRes) updateWhatsAppStatus(statusRes);
      if (campaignsRes?.campaigns) updateWorkspaceStats(campaignsRes.campaigns);
    } catch {
      // Keep clean default showcase copy if API is unavailable
    }
  }

  bindInfoModals();
  loadTelemetry();
})();
