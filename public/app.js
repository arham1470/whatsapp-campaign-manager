const state = {
  whatsapp: { status: 'initializing', qrDataUrl: null, account: null, activeCampaignId: null },
  campaigns: [],
  selectedCampaignId: null,
  selectedCampaign: null,
  sampleRecipient: { name: 'John', phone: '919876543210', variables: {} },
};

const els = {
  connectionPill: document.getElementById('connectionPill'),
  connectionText: document.getElementById('connectionText'),
  accountLabel: document.getElementById('accountLabel'),
  restartBtn: document.getElementById('restartBtn'),
  logoutBtn: document.getElementById('logoutBtn'),
  qrBanner: document.getElementById('qrBanner'),
  qrImage: document.getElementById('qrImage'),
  toast: document.getElementById('toast'),

  campaignForm: document.getElementById('campaignForm'),
  campaignName: document.getElementById('campaignName'),
  contactsFile: document.getElementById('contactsFile'),
  defaultCountryCode: document.getElementById('defaultCountryCode'),
  numbersText: document.getElementById('numbersText'),
  previewImportBtn: document.getElementById('previewImportBtn'),
  importStats: document.getElementById('importStats'),
  templateInput: document.getElementById('templateInput'),
  photoInput: document.getElementById('photoInput'),
  clearPhotoBtn: document.getElementById('clearPhotoBtn'),
  previewPhoto: document.getElementById('previewPhoto'),
  previewCaption: document.getElementById('previewCaption'),
  minDelaySec: document.getElementById('minDelaySec'),
  maxDelaySec: document.getElementById('maxDelaySec'),
  createBtn: document.getElementById('createBtn'),
  createAndStartBtn: document.getElementById('createAndStartBtn'),

  campaignSelect: document.getElementById('campaignSelect'),
  emptyState: document.getElementById('emptyState'),
  campaignDetail: document.getElementById('campaignDetail'),
  detailTitle: document.getElementById('detailTitle'),
  detailStatusBadge: document.getElementById('detailStatusBadge'),
  detailDelay: document.getElementById('detailDelay'),
  startBtn: document.getElementById('startBtn'),
  pauseBtn: document.getElementById('pauseBtn'),
  stopBtn: document.getElementById('stopBtn'),
  exportBtn: document.getElementById('exportBtn'),
  deleteBtn: document.getElementById('deleteBtn'),
  progressFill: document.getElementById('progressFill'),
  progressText: document.getElementById('progressText'),

  statTotal: document.getElementById('statTotal'),
  statPending: document.getElementById('statPending'),
  statSent: document.getElementById('statSent'),
  statDelivered: document.getElementById('statDelivered'),
  statRead: document.getElementById('statRead'),
  statFailed: document.getElementById('statFailed'),

  detailPhoto: document.getElementById('detailPhoto'),
  detailTemplateText: document.getElementById('detailTemplateText'),
  searchInput: document.getElementById('searchInput'),
  statusFilter: document.getElementById('statusFilter'),
  trackingBody: document.getElementById('trackingBody'),
};

let toastTimer = null;
function showToast(message, type = 'success') {
  els.toast.textContent = message;
  els.toast.className = `toast ${type}`;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 5000);
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function formatTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function renderStatus(snapshot) {
  state.whatsapp = snapshot;
  const statusMap = {
    initializing: 'Initializing...',
    qr: 'Scan QR Code',
    authenticated: 'Authenticated...',
    ready: 'Connected',
    disconnected: 'Disconnected',
    auth_failure: 'Auth Failed',
  };

  els.connectionPill.className = `status-pill status-${snapshot.status}`;
  els.connectionText.textContent = statusMap[snapshot.status] || snapshot.status;

  if (snapshot.account && (snapshot.account.pushname || snapshot.account.number)) {
    const label = [snapshot.account.pushname, snapshot.account.number ? `+${snapshot.account.number}` : '']
      .filter(Boolean)
      .join(' · ');
    els.accountLabel.textContent = label;
    els.accountLabel.hidden = false;
  } else {
    els.accountLabel.hidden = true;
  }

  if (snapshot.status === 'qr' && snapshot.qrDataUrl) {
    els.qrImage.src = snapshot.qrDataUrl;
    els.qrBanner.hidden = false;
  } else {
    els.qrBanner.hidden = true;
  }

  renderDetailControls();
}

function renderTemplatePreview() {
  const raw = els.templateInput.value;
  const sample = state.sampleRecipient;
  const vars = {
    name: sample.name || 'Customer',
    phone: sample.phone || '919876543210',
    ...(sample.variables || {}),
  };

  if (!raw.trim() && els.previewPhoto.hidden) {
    els.previewCaption.textContent = 'Type a template or attach a photo to preview...';
    els.previewCaption.classList.add('muted');
    return;
  }

  const rendered = raw.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    const lower = key.toLowerCase();
    const match = Object.keys(vars).find((k) => k.toLowerCase() === lower);
    return match !== undefined ? String(vars[match] ?? '') : '';
  });

  els.previewCaption.textContent = rendered || '(Photo only, no caption)';
  els.previewCaption.classList.toggle('muted', !rendered);
}

async function previewImport() {
  const formData = new FormData();
  if (els.contactsFile.files[0]) {
    formData.append('contactsFile', els.contactsFile.files[0]);
  }
  formData.append('numbersText', els.numbersText.value);
  formData.append('defaultCountryCode', els.defaultCountryCode.value);

  try {
    const data = await apiJson('/api/import-preview', { method: 'POST', body: formData });
    els.importStats.hidden = false;
    els.importStats.textContent = `Valid: ${data.totalValid} · Duplicates skipped: ${data.duplicateCount} · Invalid: ${data.invalidCount}`;
    if (data.sample && data.sample[0]) {
      state.sampleRecipient = data.sample[0];
      renderTemplatePreview();
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function buildCampaignFormData() {
  const formData = new FormData();
  formData.append('name', els.campaignName.value);
  formData.append('template', els.templateInput.value);
  formData.append('defaultCountryCode', els.defaultCountryCode.value);
  formData.append('numbersText', els.numbersText.value);
  formData.append('minDelaySec', els.minDelaySec.value);
  formData.append('maxDelaySec', els.maxDelaySec.value);

  if (els.contactsFile.files[0]) {
    formData.append('contactsFile', els.contactsFile.files[0]);
  }
  if (els.photoInput.files[0]) {
    formData.append('photo', els.photoInput.files[0]);
  }
  return formData;
}

async function handleCreateCampaign(startImmediately) {
  els.createBtn.disabled = true;
  els.createAndStartBtn.disabled = true;

  try {
    const formData = buildCampaignFormData();
    const created = await apiJson('/api/campaigns', {
      method: 'POST',
      body: formData,
    });

    const campaignId = created.campaign.id;
    await loadCampaigns(campaignId);

    if (startImmediately) {
      await apiJson(`/api/campaigns/${campaignId}/start`, { method: 'POST' });
      await loadCampaignDetail(campaignId);
      showToast(`Campaign "${created.campaign.name}" started (${created.importSummary.valid} recipients).`);
    } else {
      showToast(`Campaign "${created.campaign.name}" saved (${created.importSummary.valid} recipients).`);
    }

    els.campaignForm.reset();
    els.minDelaySec.value = '5';
    els.maxDelaySec.value = '10';
    els.importStats.hidden = true;
    els.previewPhoto.hidden = true;
    els.previewPhoto.removeAttribute('src');
    els.clearPhotoBtn.hidden = true;
    renderTemplatePreview();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    els.createBtn.disabled = false;
    els.createAndStartBtn.disabled = false;
  }
}

async function loadCampaigns(preferId = null) {
  const data = await apiJson('/api/campaigns');
  state.campaigns = data.campaigns || [];

  els.campaignSelect.innerHTML = '';
  for (const c of state.campaigns) {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = `${c.name} (${c.stats.completed}/${c.stats.total}) [${c.status}]`;
    els.campaignSelect.appendChild(opt);
  }

  if (state.campaigns.length === 0) {
    state.selectedCampaignId = null;
    state.selectedCampaign = null;
    els.emptyState.hidden = false;
    els.campaignDetail.hidden = true;
    return;
  }

  const targetId =
    (preferId && state.campaigns.some((c) => c.id === preferId) && preferId) ||
    (state.selectedCampaignId && state.campaigns.some((c) => c.id === state.selectedCampaignId) && state.selectedCampaignId) ||
    state.campaigns[0].id;

  state.selectedCampaignId = targetId;
  els.campaignSelect.value = targetId;
  els.emptyState.hidden = true;
  els.campaignDetail.hidden = false;

  await loadCampaignDetail(targetId);
}

async function loadCampaignDetail(id) {
  if (!id) return;
  const detail = await apiJson(`/api/campaigns/${id}`);
  state.selectedCampaign = detail;
  renderCampaignDetail();
}

function renderDetailControls() {
  const c = state.selectedCampaign;
  if (!c) return;

  const isRunning = c.status === 'running';
  const hasPending = c.stats.pending > 0;
  const waReady = state.whatsapp.status === 'ready';

  els.startBtn.disabled = isRunning || !hasPending || !waReady;
  els.startBtn.textContent = c.status === 'paused' ? 'Resume' : 'Start';
  els.pauseBtn.disabled = !isRunning;
  els.stopBtn.disabled = c.status === 'completed' || c.status === 'stopped';
  els.deleteBtn.disabled = isRunning;
}

function renderCampaignDetail() {
  const c = state.selectedCampaign;
  if (!c) return;

  els.detailTitle.textContent = c.name;
  els.detailStatusBadge.textContent = c.status;
  els.detailStatusBadge.className = `badge badge-${c.status}`;
  els.detailDelay.textContent = `Delay: ${c.minDelaySec}–${c.maxDelaySec}s`;
  els.exportBtn.href = `/api/campaigns/${c.id}/export`;

  const total = c.stats.total || 0;
  const processed = c.stats.completed || 0;
  const pct = total > 0 ? Math.round((processed / total) * 100) : 0;
  els.progressFill.style.width = `${pct}%`;
  els.progressText.textContent = `${processed} / ${total} processed (${pct}%)`;

  els.statTotal.textContent = total;
  els.statPending.textContent = c.stats.pending;
  els.statSent.textContent = c.stats.sent;
  els.statDelivered.textContent = c.stats.delivered;
  els.statRead.textContent = c.stats.read;
  els.statFailed.textContent = c.stats.failed;

  if (c.media && c.media.url) {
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

function renderTrackingRows() {
  const c = state.selectedCampaign;
  if (!c) return;

  const q = els.searchInput.value.trim().toLowerCase();
  const statusFilter = els.statusFilter.value;

  const filtered = c.recipients.filter((r) => {
    if (statusFilter !== 'all' && r.status !== statusFilter) return false;
    if (q) {
      const hay = `${r.phone} ${r.name || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  els.trackingBody.innerHTML = '';
  if (filtered.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 7;
    td.className = 'muted';
    td.textContent = 'No matching recipients.';
    tr.appendChild(td);
    els.trackingBody.appendChild(tr);
    return;
  }

  for (const r of filtered) {
    const tr = document.createElement('tr');

    const tdPhone = document.createElement('td');
    tdPhone.className = 'mono';
    tdPhone.textContent = `+${r.phone}`;

    const tdName = document.createElement('td');
    tdName.textContent = r.name || '—';

    const tdStatus = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = `badge badge-${r.status}`;
    badge.textContent = r.status;
    tdStatus.appendChild(badge);

    const tdSent = document.createElement('td');
    tdSent.className = 'mono';
    tdSent.textContent = formatTime(r.sentAt);

    const tdDelivered = document.createElement('td');
    tdDelivered.className = 'mono';
    tdDelivered.textContent = formatTime(r.deliveredAt);

    const tdRead = document.createElement('td');
    tdRead.className = 'mono';
    tdRead.textContent = formatTime(r.readAt);

    const tdNotes = document.createElement('td');
    tdNotes.className = 'notes-cell';
    tdNotes.textContent = r.error || '';

    tr.append(tdPhone, tdName, tdStatus, tdSent, tdDelivered, tdRead, tdNotes);
    els.trackingBody.appendChild(tr);
  }
}

// --- Event Listeners ---
els.templateInput.addEventListener('input', renderTemplatePreview);

document.querySelectorAll('.chip[data-var]').forEach((chip) => {
  chip.addEventListener('click', () => {
    const token = chip.getAttribute('data-var');
    const input = els.templateInput;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    input.value = input.value.slice(0, start) + token + input.value.slice(end);
    input.focus();
    input.selectionStart = input.selectionEnd = start + token.length;
    renderTemplatePreview();
  });
});

els.photoInput.addEventListener('change', () => {
  const file = els.photoInput.files[0];
  if (!file) {
    els.previewPhoto.hidden = true;
    els.clearPhotoBtn.hidden = true;
    renderTemplatePreview();
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    els.previewPhoto.src = reader.result;
    els.previewPhoto.hidden = false;
    els.clearPhotoBtn.hidden = false;
    renderTemplatePreview();
  };
  reader.readAsDataURL(file);
});

els.clearPhotoBtn.addEventListener('click', () => {
  els.photoInput.value = '';
  els.previewPhoto.hidden = true;
  els.previewPhoto.removeAttribute('src');
  els.clearPhotoBtn.hidden = true;
  renderTemplatePreview();
});

els.previewImportBtn.addEventListener('click', previewImport);
els.contactsFile.addEventListener('change', previewImport);

els.campaignForm.addEventListener('submit', (e) => {
  e.preventDefault();
  handleCreateCampaign(false);
});
els.createAndStartBtn.addEventListener('click', () => handleCreateCampaign(true));

els.campaignSelect.addEventListener('change', () => {
  loadCampaignDetail(els.campaignSelect.value);
});

els.searchInput.addEventListener('input', renderTrackingRows);
els.statusFilter.addEventListener('change', renderTrackingRows);

els.startBtn.addEventListener('click', async () => {
  if (!state.selectedCampaignId) return;
  try {
    await apiJson(`/api/campaigns/${state.selectedCampaignId}/start`, { method: 'POST' });
    await loadCampaignDetail(state.selectedCampaignId);
  } catch (err) {
    showToast(err.message, 'error');
  }
});

els.pauseBtn.addEventListener('click', async () => {
  if (!state.selectedCampaignId) return;
  try {
    await apiJson(`/api/campaigns/${state.selectedCampaignId}/pause`, { method: 'POST' });
  } catch (err) {
    showToast(err.message, 'error');
  }
});

els.stopBtn.addEventListener('click', async () => {
  if (!state.selectedCampaignId) return;
  try {
    await apiJson(`/api/campaigns/${state.selectedCampaignId}/stop`, { method: 'POST' });
    await loadCampaignDetail(state.selectedCampaignId);
  } catch (err) {
    showToast(err.message, 'error');
  }
});

els.deleteBtn.addEventListener('click', async () => {
  if (!state.selectedCampaignId) return;
  if (!confirm('Delete this campaign and its tracking history?')) return;
  try {
    await apiJson(`/api/campaigns/${state.selectedCampaignId}`, { method: 'DELETE' });
    await loadCampaigns();
    showToast('Campaign deleted.');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

els.restartBtn.addEventListener('click', async () => {
  try {
    await apiJson('/api/whatsapp/restart', { method: 'POST' });
    showToast('Restarting WhatsApp client...');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

els.logoutBtn.addEventListener('click', async () => {
  if (!confirm('Log out and clear the saved WhatsApp session?')) return;
  try {
    await apiJson('/api/whatsapp/logout', { method: 'POST' });
    showToast('Logged out. Scan the new QR code to reconnect.');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// --- Initialize & Subscribe to Live Events ---
function connectEvents() {
  const es = new EventSource('/api/events');

  es.addEventListener('status', (event) => {
    renderStatus(JSON.parse(event.data));
  });

  es.addEventListener('campaign', async (event) => {
    const payload = JSON.parse(event.data);
    const idx = state.campaigns.findIndex((c) => c.id === payload.campaignId);
    if (idx !== -1) {
      state.campaigns[idx] = payload.summary;
    } else {
      state.campaigns.unshift(payload.summary);
    }

    const opt = Array.from(els.campaignSelect.options).find((o) => o.value === payload.campaignId);
    if (opt) {
      opt.textContent = `${payload.summary.name} (${payload.summary.stats.completed}/${payload.summary.stats.total}) [${payload.summary.status}]`;
    }

    if (state.selectedCampaignId === payload.campaignId) {
      await loadCampaignDetail(payload.campaignId);
    }
  });

  es.addEventListener('campaignDeleted', async () => {
    await loadCampaigns();
  });
}

(async function init() {
  renderTemplatePreview();
  const status = await apiJson('/api/status');
  renderStatus(status);
  await loadCampaigns();
  connectEvents();
})();
