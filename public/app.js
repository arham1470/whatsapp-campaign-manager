const state = {
  whatsapp: { status: 'initializing', qrDataUrl: null, account: null, activeCampaignId: null },
  campaigns: [], selectedCampaignId: null, selectedCampaign: null,
  sampleRecipient: { name: 'John', phone: '919876543210', variables: {} },
  currentView: 'dashboard', confirmAction: null,
};

const $ = (id) => document.getElementById(id);
const els = {
  sidebar: $('sidebar'), sidebarCollapse: $('sidebarCollapse'), mobileMenuBtn: $('mobileMenuBtn'), sidebarScrim: $('sidebarScrim'),
  pageTitle: $('pageTitle'), pageEyebrow: $('pageEyebrow'), connectionPill: $('connectionPill'), connectionText: $('connectionText'),
  accountBlock: $('accountBlock'), accountName: $('accountName'), accountLabel: $('accountLabel'), accountAvatar: $('accountAvatar'),
  restartBtn: $('restartBtn'), logoutBtn: $('logoutBtn'), qrBanner: $('qrBanner'), qrImage: $('qrImage'), toastRegion: $('toastRegion'),
  campaignForm: $('campaignForm'), campaignName: $('campaignName'), contactsFile: $('contactsFile'), contactDropzone: $('contactDropzone'),
  contactsFileName: $('contactsFileName'), defaultCountryCode: $('defaultCountryCode'), numbersText: $('numbersText'),
  previewImportBtn: $('previewImportBtn'), importStats: $('importStats'), importTotal: $('importTotal'), importValid: $('importValid'),
  importInvalid: $('importInvalid'), importDuplicates: $('importDuplicates'), templateInput: $('templateInput'), characterCount: $('characterCount'),
  photoInput: $('photoInput'), photoDropzone: $('photoDropzone'), photoFileName: $('photoFileName'), photoFileMeta: $('photoFileMeta'),
  clearPhotoBtn: $('clearPhotoBtn'), previewPhoto: $('previewPhoto'), previewCaption: $('previewCaption'), previewTime: $('previewTime'),
  minDelaySec: $('minDelaySec'), maxDelaySec: $('maxDelaySec'), createBtn: $('createBtn'), createAndStartBtn: $('createAndStartBtn'),
  dashCampaigns: $('dashCampaigns'), dashCampaignMeta: $('dashCampaignMeta'), dashContacts: $('dashContacts'), dashSent: $('dashSent'),
  dashSentMeta: $('dashSentMeta'), dashDelivered: $('dashDelivered'), dashDeliveryRate: $('dashDeliveryRate'), dashRead: $('dashRead'),
  dashReadRate: $('dashReadRate'), dashFailed: $('dashFailed'), dashFailureRate: $('dashFailureRate'), performanceChart: $('performanceChart'),
  healthDonut: $('healthDonut'), healthLegend: $('healthLegend'), recentCampaignsBody: $('recentCampaignsBody'),
  historySearch: $('historySearch'), historyStatusFilter: $('historyStatusFilter'), historyBody: $('historyBody'), campaignSelect: $('campaignSelect'),
  emptyState: $('emptyState'), campaignDetail: $('campaignDetail'), detailTitle: $('detailTitle'), detailStatusBadge: $('detailStatusBadge'),
  detailDelay: $('detailDelay'), detailDates: $('detailDates'), startBtn: $('startBtn'), pauseBtn: $('pauseBtn'), stopBtn: $('stopBtn'),
  exportBtn: $('exportBtn'), deleteBtn: $('deleteBtn'), progressFill: $('progressFill'), progressText: $('progressText'),
  progressPercent: $('progressPercent'), remainingText: $('remainingText'), statTotal: $('statTotal'), statPending: $('statPending'),
  statSent: $('statSent'), statDelivered: $('statDelivered'), statRead: $('statRead'), statFailed: $('statFailed'),
  detailPhoto: $('detailPhoto'), detailTemplateText: $('detailTemplateText'), searchInput: $('searchInput'), statusFilter: $('statusFilter'),
  trackingBody: $('trackingBody'), confirmModal: $('confirmModal'), confirmTitle: $('confirmTitle'), confirmMessage: $('confirmMessage'),
  confirmCancel: $('confirmCancel'), confirmAccept: $('confirmAccept'),
};

const escapeHtml = (value) => String(value ?? '').replace(/[&<>'"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[ch]);
const number = (value) => new Intl.NumberFormat().format(Number(value) || 0);
const pct = (part, total) => total ? `${Math.round((part / total) * 100)}%` : '0%';

async function apiJson(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function showToast(message, type = 'success') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  els.toastRegion.appendChild(toast);
  window.setTimeout(() => toast.remove(), 4800);
}

function askConfirmation({ title, message, confirmLabel = 'Confirm', onConfirm }) {
  els.confirmTitle.textContent = title;
  els.confirmMessage.textContent = message;
  els.confirmAccept.textContent = confirmLabel;
  state.confirmAction = onConfirm;
  els.confirmModal.hidden = false;
  els.confirmAccept.focus();
}

function closeConfirmation() { els.confirmModal.hidden = true; state.confirmAction = null; }

function formatDate(iso, short = false) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString([], short ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function iconUse(id) { return `<svg aria-hidden="true"><use href="#${id}"/></svg>`; }
function badge(status) { return `<span class="badge badge-${escapeHtml(status)}">${escapeHtml(status)}</span>`; }

function navigate(view, campaignId = null) {
  const target = $(`view-${view}`);
  if (!target) return;
  state.currentView = view;
  document.querySelectorAll('.view').forEach((node) => node.classList.toggle('is-active', node === target));
  document.querySelectorAll('.nav-item').forEach((node) => node.classList.toggle('is-active', node.dataset.view === view));
  els.pageTitle.textContent = target.dataset.pageTitle;
  els.pageEyebrow.textContent = target.dataset.pageEyebrow;
  closeMobileNav();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (campaignId) {
    state.selectedCampaignId = campaignId;
    els.campaignSelect.value = campaignId;
    loadCampaignDetail(campaignId).catch((err) => showToast(err.message, 'error'));
  }
  if (view === 'history') renderHistory();
  if (view === 'dashboard') renderDashboard();
}

function closeMobileNav() { document.body.classList.remove('mobile-nav-open'); els.sidebarScrim.hidden = true; }

function renderStatus(snapshot) {
  state.whatsapp = snapshot;
  const labels = { initializing: 'Connecting', qr: 'Scan QR code', authenticated: 'Authenticating', ready: 'Connected', disconnected: 'Disconnected', auth_failure: 'Connection error' };
  els.connectionPill.className = `connection-pill status-${snapshot.status}`;
  els.connectionText.textContent = labels[snapshot.status] || snapshot.status;
  const account = snapshot.account;
  if (account && (account.pushname || account.number)) {
    els.accountName.textContent = account.pushname || 'WhatsApp';
    els.accountLabel.textContent = account.number ? `+${account.number}` : 'Connected account';
    els.accountAvatar.textContent = (account.pushname || 'WA').slice(0, 2).toUpperCase();
    els.accountBlock.hidden = false;
  } else { els.accountBlock.hidden = true; }
  if (snapshot.status === 'qr' && snapshot.qrDataUrl) { els.qrImage.src = snapshot.qrDataUrl; els.qrBanner.hidden = false; }
  else { els.qrBanner.hidden = true; }
  renderDetailControls();
}

function aggregateStats() {
  return state.campaigns.reduce((total, campaign) => {
    const stats = campaign.stats || {};
    Object.keys(total).forEach((key) => { total[key] += Number(stats[key]) || 0; });
    return total;
  }, { total: 0, pending: 0, sending: 0, sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0, completed: 0 });
}

function successfulCount(stats) { return (stats.sent || 0) + (stats.delivered || 0) + (stats.read || 0); }
function deliveredCount(stats) { return (stats.delivered || 0) + (stats.read || 0); }

function renderDashboard() {
  const totals = aggregateStats();
  const sent = successfulCount(totals);
  const delivered = deliveredCount(totals);
  els.dashCampaigns.textContent = number(state.campaigns.length);
  els.dashCampaignMeta.textContent = state.campaigns.length ? `${state.campaigns.filter((c) => c.status === 'running').length} currently running` : 'No campaigns yet';
  els.dashContacts.textContent = number(totals.total);
  els.dashSent.textContent = number(sent);
  els.dashSentMeta.textContent = `${number(totals.completed)} processed`;
  els.dashDelivered.textContent = number(delivered);
  els.dashDeliveryRate.textContent = `${pct(delivered, sent)} delivery rate`;
  els.dashRead.textContent = number(totals.read);
  els.dashReadRate.textContent = `${pct(totals.read, delivered)} read rate`;
  els.dashFailed.textContent = number(totals.failed);
  els.dashFailureRate.textContent = `${pct(totals.failed, totals.completed)} failure rate`;
  renderPerformanceChart(); renderHealth(); renderRecentCampaigns();
}

function renderPerformanceChart() {
  const campaigns = state.campaigns.slice(0, 8).reverse();
  if (!campaigns.length) { els.performanceChart.innerHTML = '<div class="empty-row" style="margin:auto;color:#94a3b8;font-size:.75rem">Performance appears after you create a campaign.</div>'; return; }
  const max = Math.max(1, ...campaigns.flatMap((c) => [successfulCount(c.stats), deliveredCount(c.stats), c.stats.read || 0, c.stats.failed || 0]));
  els.performanceChart.innerHTML = campaigns.map((c) => {
    const bars = [['sent', successfulCount(c.stats)], ['delivered', deliveredCount(c.stats)], ['read', c.stats.read || 0], ['failed', c.stats.failed || 0]];
    return `<div class="chart-group" title="${escapeHtml(c.name)}">${bars.map(([kind, value]) => `<i class="chart-bar bar-${kind}" style="height:${Math.max(2, (value / max) * 100)}%" title="${kind}: ${value}"></i>`).join('')}<span class="chart-label">${escapeHtml(c.name)}</span></div>`;
  }).join('');
}

function renderHealth() {
  const colors = { completed: '#16a34a', running: '#087f6e', paused: '#d97706', draft: '#94a3b8', stopped: '#dc2626' };
  const counts = state.campaigns.reduce((map, c) => { map[c.status] = (map[c.status] || 0) + 1; return map; }, {});
  const total = state.campaigns.length;
  let cursor = 0;
  const segments = Object.entries(counts).map(([status, count]) => { const start = cursor; cursor += (count / Math.max(total, 1)) * 100; return `${colors[status] || '#64748b'} ${start}% ${cursor}%`; });
  const donut = els.healthDonut.querySelector('.donut');
  donut.style.background = total ? `conic-gradient(${segments.join(',')})` : '#e2e8f0';
  donut.innerHTML = `<span><strong>${number(total)}</strong>total</span>`;
  els.healthLegend.innerHTML = total ? Object.entries(counts).map(([status, count]) => `<div class="health-row"><i style="background:${colors[status] || '#64748b'}"></i><span>${escapeHtml(status)}</span><strong>${count}</strong></div>`).join('') : '<span style="font-size:.72rem;color:#94a3b8">No campaign data</span>';
}

function campaignRow(c, compact = false) {
  return `<tr><td><div class="campaign-cell"><span class="campaign-cell-icon">${iconUse('i-campaign')}</span><div><strong>${escapeHtml(c.name)}</strong><span>${escapeHtml((c.template || 'Photo campaign').slice(0, 46))}</span></div></div></td>${compact ? `<td>${badge(c.status)}</td><td>${number(c.stats.total)}</td><td>${number(deliveredCount(c.stats))}</td><td>${number(c.stats.read)}</td><td>${formatDate(c.createdAt, true)}</td>` : `<td>${formatDate(c.createdAt)}</td><td>${number(c.stats.total)}</td><td>${number(deliveredCount(c.stats))}</td><td>${number(c.stats.failed)}</td><td>${badge(c.status)}</td>`}<td><button class="table-action" type="button" data-open-campaign="${escapeHtml(c.id)}">View details</button></td></tr>`;
}

function renderRecentCampaigns() {
  els.recentCampaignsBody.innerHTML = state.campaigns.length ? state.campaigns.slice(0, 5).map((c) => campaignRow(c, true)).join('') : '<tr class="empty-row"><td colspan="7">No campaigns yet. Create one to see activity here.</td></tr>';
}

function renderHistory() {
  const query = els.historySearch.value.trim().toLowerCase();
  const status = els.historyStatusFilter.value;
  const filtered = state.campaigns.filter((c) => (!query || c.name.toLowerCase().includes(query)) && (status === 'all' || c.status === status));
  els.historyBody.innerHTML = filtered.length ? filtered.map((c) => campaignRow(c)).join('') : '<tr class="empty-row"><td colspan="7">No campaigns match your search.</td></tr>';
}

function renderTemplatePreview() {
  const raw = els.templateInput.value;
  const vars = { name: state.sampleRecipient.name || 'Customer', phone: state.sampleRecipient.phone || '919876543210', ...(state.sampleRecipient.variables || {}) };
  const rendered = raw.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => { const match = Object.keys(vars).find((item) => item.toLowerCase() === key.toLowerCase()); return match === undefined ? '' : String(vars[match] ?? ''); });
  const hasPhoto = !els.previewPhoto.hidden;
  els.previewCaption.textContent = rendered || (hasPhoto ? '(Photo only, no caption)' : 'Your message will appear here...');
  els.previewCaption.classList.toggle('preview-placeholder', !rendered);
  els.characterCount.textContent = `${raw.length} character${raw.length === 1 ? '' : 's'}`;
  els.previewTime.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function setContactsFile(file) {
  if (!file) { els.contactsFileName.textContent = 'CSV columns can include phone, name, and custom variables'; return; }
  els.contactsFileName.textContent = `${file.name} · ${formatBytes(file.size)}`;
}
function formatBytes(bytes) { if (!bytes) return '0 KB'; return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`; }

async function previewImport() {
  const formData = new FormData();
  if (els.contactsFile.files[0]) formData.append('contactsFile', els.contactsFile.files[0]);
  formData.append('numbersText', els.numbersText.value);
  formData.append('defaultCountryCode', els.defaultCountryCode.value);
  els.previewImportBtn.disabled = true; els.previewImportBtn.textContent = 'Checking…';
  try {
    const data = await apiJson('/api/import-preview', { method: 'POST', body: formData });
    const total = data.totalValid + data.invalidCount + data.duplicateCount;
    els.importTotal.textContent = number(total); els.importValid.textContent = number(data.totalValid); els.importInvalid.textContent = number(data.invalidCount); els.importDuplicates.textContent = number(data.duplicateCount); els.importStats.hidden = false;
    if (data.sample?.[0]) { state.sampleRecipient = data.sample[0]; renderTemplatePreview(); }
    showToast(`${data.totalValid} valid contact${data.totalValid === 1 ? '' : 's'} found.`);
  } catch (err) { showToast(err.message, 'error'); }
  finally { els.previewImportBtn.disabled = false; els.previewImportBtn.textContent = 'Check numbers'; }
}

function buildCampaignFormData() {
  const formData = new FormData();
  ['name', 'template', 'defaultCountryCode', 'numbersText', 'minDelaySec', 'maxDelaySec'].forEach((name) => formData.append(name, els.campaignForm.elements[name].value));
  if (els.contactsFile.files[0]) formData.append('contactsFile', els.contactsFile.files[0]);
  if (els.photoInput.files[0]) formData.append('photo', els.photoInput.files[0]);
  return formData;
}

async function handleCreateCampaign(startImmediately) {
  if (Number(els.maxDelaySec.value) < Number(els.minDelaySec.value)) { showToast('Maximum delay must be equal to or greater than minimum delay.', 'error'); els.maxDelaySec.focus(); return; }
  if (!els.templateInput.value.trim() && !els.photoInput.files[0]) { showToast('Add a message or an image before creating the campaign.', 'error'); els.templateInput.focus(); return; }
  els.createBtn.disabled = true; els.createAndStartBtn.disabled = true;
  const originalLabel = els.createAndStartBtn.innerHTML;
  if (startImmediately) els.createAndStartBtn.textContent = 'Creating…'; else els.createBtn.textContent = 'Saving…';
  try {
    const created = await apiJson('/api/campaigns', { method: 'POST', body: buildCampaignFormData() });
    const id = created.campaign.id;
    await loadCampaigns(id);
    if (startImmediately) { await apiJson(`/api/campaigns/${id}/start`, { method: 'POST' }); await loadCampaignDetail(id); showToast(`Campaign “${created.campaign.name}” started for ${created.importSummary.valid} recipients.`); navigate('monitor', id); }
    else { showToast(`Campaign “${created.campaign.name}” saved as a draft.`); navigate('history'); }
    resetCampaignForm();
  } catch (err) { showToast(err.message, 'error'); }
  finally { els.createBtn.disabled = false; els.createAndStartBtn.disabled = false; els.createBtn.textContent = 'Save draft'; els.createAndStartBtn.innerHTML = originalLabel; }
}

function resetCampaignForm() {
  els.campaignForm.reset(); els.minDelaySec.value = '5'; els.maxDelaySec.value = '10'; els.importStats.hidden = true;
  els.previewPhoto.hidden = true; els.previewPhoto.removeAttribute('src'); els.clearPhotoBtn.hidden = true;
  els.photoFileName.textContent = 'Choose an image'; els.photoFileMeta.textContent = 'JPG, PNG, WebP or GIF · max 16 MB'; setContactsFile(null); renderTemplatePreview();
}

async function loadCampaigns(preferId = null) {
  const data = await apiJson('/api/campaigns');
  state.campaigns = data.campaigns || [];
  els.campaignSelect.innerHTML = state.campaigns.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)} · ${escapeHtml(c.status)}</option>`).join('');
  renderDashboard(); renderHistory();
  if (!state.campaigns.length) { state.selectedCampaignId = null; state.selectedCampaign = null; els.emptyState.hidden = false; els.campaignDetail.hidden = true; return; }
  const target = [preferId, state.selectedCampaignId, state.campaigns[0].id].find((id) => id && state.campaigns.some((c) => c.id === id));
  state.selectedCampaignId = target; els.campaignSelect.value = target; els.emptyState.hidden = true; els.campaignDetail.hidden = false; await loadCampaignDetail(target);
}

async function loadCampaignDetail(id) {
  if (!id) return;
  state.selectedCampaignId = id;
  state.selectedCampaign = await apiJson(`/api/campaigns/${id}`);
  els.campaignSelect.value = id;
  renderCampaignDetail();
}

function renderDetailControls() {
  const c = state.selectedCampaign; if (!c) return;
  const running = c.status === 'running'; const hasPending = c.stats.pending > 0; const ready = state.whatsapp.status === 'ready';
  els.startBtn.disabled = running || !hasPending || !ready;
  const startLabel = els.startBtn.querySelector('span'); if (startLabel) startLabel.textContent = c.status === 'paused' ? 'Resume' : 'Start';
  els.pauseBtn.disabled = !running; els.stopBtn.disabled = ['completed', 'stopped'].includes(c.status); els.deleteBtn.disabled = running;
}

function renderCampaignDetail() {
  const c = state.selectedCampaign; if (!c) return;
  els.detailTitle.textContent = c.name; els.detailStatusBadge.textContent = c.status; els.detailStatusBadge.className = `badge badge-${c.status}`;
  els.detailDelay.textContent = `${c.minDelaySec}–${c.maxDelaySec}s delay`; els.detailDates.textContent = `Created ${formatDate(c.createdAt)}${c.startedAt ? ` · Started ${formatTime(c.startedAt)}` : ''}`; els.exportBtn.href = `/api/campaigns/${c.id}/export`;
  const total = c.stats.total || 0; const processed = c.stats.completed || 0; const progress = total ? Math.round((processed / total) * 100) : 0;
  els.progressFill.style.width = `${progress}%`; els.progressText.textContent = `${number(processed)} of ${number(total)} processed`; els.progressPercent.textContent = `${progress}% complete`; els.remainingText.textContent = `${number(Math.max(0, total - processed))} remaining`;
  els.statTotal.textContent = number(total); els.statPending.textContent = number(c.stats.pending); els.statSent.textContent = number(c.stats.sent); els.statDelivered.textContent = number(c.stats.delivered); els.statRead.textContent = number(c.stats.read); els.statFailed.textContent = number(c.stats.failed);
  if (c.media?.url) { els.detailPhoto.src = c.media.url; els.detailPhoto.hidden = false; } else { els.detailPhoto.hidden = true; els.detailPhoto.removeAttribute('src'); }
  els.detailTemplateText.textContent = c.template || '(Photo only, no caption)'; renderDetailControls(); renderTrackingRows();
}

function renderTrackingRows() {
  const c = state.selectedCampaign; if (!c) return;
  const query = els.searchInput.value.trim().toLowerCase(); const filter = els.statusFilter.value;
  const rows = c.recipients.filter((r) => (filter === 'all' || r.status === filter) && (!query || `${r.phone} ${r.name || ''}`.toLowerCase().includes(query)));
  els.trackingBody.innerHTML = rows.length ? rows.map((r) => `<tr><td class="mono">+${escapeHtml(r.phone)}</td><td>${escapeHtml(r.name || '—')}</td><td>${badge(r.status)}</td><td class="mono">${formatTime(r.sentAt)}</td><td class="mono">${formatTime(r.deliveredAt)}</td><td class="mono">${formatTime(r.readAt)}</td><td class="notes-cell">${escapeHtml(r.error || '—')}</td></tr>`).join('') : '<tr class="empty-row"><td colspan="7">No recipients match these filters.</td></tr>';
}

async function campaignAction(action) {
  if (!state.selectedCampaignId) return;
  try { await apiJson(`/api/campaigns/${state.selectedCampaignId}/${action}`, { method: 'POST' }); await loadCampaignDetail(state.selectedCampaignId); showToast(action === 'pause' ? 'Campaign paused.' : action === 'stop' ? 'Campaign stopped.' : 'Campaign started.'); }
  catch (err) { showToast(err.message, 'error'); }
}

function bindDropzone(zone, input, callback) {
  ['dragenter', 'dragover'].forEach((event) => zone.addEventListener(event, (e) => { e.preventDefault(); zone.classList.add('is-dragging'); }));
  ['dragleave', 'drop'].forEach((event) => zone.addEventListener(event, (e) => { e.preventDefault(); zone.classList.remove('is-dragging'); }));
  zone.addEventListener('drop', (e) => { const file = e.dataTransfer.files[0]; if (!file) return; const transfer = new DataTransfer(); transfer.items.add(file); input.files = transfer.files; callback(file); });
}

document.querySelectorAll('.nav-item').forEach((button) => button.addEventListener('click', () => navigate(button.dataset.view)));
document.querySelectorAll('[data-view-link]').forEach((button) => button.addEventListener('click', () => navigate(button.dataset.viewLink)));
document.addEventListener('click', (event) => { const button = event.target.closest('[data-open-campaign]'); if (button) navigate('monitor', button.dataset.openCampaign); });
els.sidebarCollapse.addEventListener('click', () => document.body.classList.toggle('sidebar-collapsed'));
els.mobileMenuBtn.addEventListener('click', () => { document.body.classList.add('mobile-nav-open'); els.sidebarScrim.hidden = false; }); els.sidebarScrim.addEventListener('click', closeMobileNav);
els.templateInput.addEventListener('input', renderTemplatePreview);
document.querySelectorAll('.chip[data-var]').forEach((chip) => chip.addEventListener('click', () => { const token = chip.dataset.var; const start = els.templateInput.selectionStart ?? els.templateInput.value.length; const end = els.templateInput.selectionEnd ?? els.templateInput.value.length; els.templateInput.setRangeText(token, start, end, 'end'); els.templateInput.focus(); renderTemplatePreview(); }));
els.contactsFile.addEventListener('change', () => { setContactsFile(els.contactsFile.files[0]); if (els.contactsFile.files[0]) previewImport(); });
bindDropzone(els.contactDropzone, els.contactsFile, (file) => { setContactsFile(file); previewImport(); });
els.photoInput.addEventListener('change', () => setPhoto(els.photoInput.files[0])); bindDropzone(els.photoDropzone, els.photoInput, setPhoto);
function setPhoto(file) { if (!file) return; if (!file.type.startsWith('image/')) { showToast('Please choose an image file.', 'error'); els.photoInput.value = ''; return; } els.photoFileName.textContent = file.name; els.photoFileMeta.textContent = `${file.type || 'Image'} · ${formatBytes(file.size)}`; const reader = new FileReader(); reader.onload = () => { els.previewPhoto.src = reader.result; els.previewPhoto.hidden = false; els.clearPhotoBtn.hidden = false; renderTemplatePreview(); }; reader.readAsDataURL(file); }
els.clearPhotoBtn.addEventListener('click', () => { els.photoInput.value = ''; els.previewPhoto.hidden = true; els.previewPhoto.removeAttribute('src'); els.clearPhotoBtn.hidden = true; els.photoFileName.textContent = 'Choose an image'; els.photoFileMeta.textContent = 'JPG, PNG, WebP or GIF · max 16 MB'; renderTemplatePreview(); });
els.previewImportBtn.addEventListener('click', previewImport); els.campaignForm.addEventListener('submit', (e) => { e.preventDefault(); handleCreateCampaign(false); }); els.createAndStartBtn.addEventListener('click', () => handleCreateCampaign(true));
els.historySearch.addEventListener('input', renderHistory); els.historyStatusFilter.addEventListener('change', renderHistory); els.searchInput.addEventListener('input', renderTrackingRows); els.statusFilter.addEventListener('change', renderTrackingRows); els.campaignSelect.addEventListener('change', () => loadCampaignDetail(els.campaignSelect.value).catch((err) => showToast(err.message, 'error')));
els.startBtn.addEventListener('click', () => campaignAction('start')); els.pauseBtn.addEventListener('click', () => campaignAction('pause'));
els.stopBtn.addEventListener('click', () => askConfirmation({ title: 'Stop this campaign?', message: 'All remaining pending recipients will be marked as skipped. This cannot be resumed.', confirmLabel: 'Stop campaign', onConfirm: () => campaignAction('stop') }));
els.deleteBtn.addEventListener('click', () => askConfirmation({ title: 'Delete this campaign?', message: 'The campaign and its complete tracking history will be permanently removed.', confirmLabel: 'Delete campaign', onConfirm: async () => { try { await apiJson(`/api/campaigns/${state.selectedCampaignId}`, { method: 'DELETE' }); await loadCampaigns(); showToast('Campaign deleted.'); } catch (err) { showToast(err.message, 'error'); } } }));
els.restartBtn.addEventListener('click', async () => { els.restartBtn.disabled = true; try { await apiJson('/api/whatsapp/restart', { method: 'POST' }); showToast('WhatsApp session is restarting.'); } catch (err) { showToast(err.message, 'error'); } finally { els.restartBtn.disabled = false; } });
els.logoutBtn.addEventListener('click', () => askConfirmation({ title: 'Log out of WhatsApp?', message: 'The saved WhatsApp session will be cleared and you will need to scan a new QR code.', confirmLabel: 'Log out', onConfirm: async () => { try { await apiJson('/api/whatsapp/logout', { method: 'POST' }); showToast('Logged out. Scan the new QR code to reconnect.'); } catch (err) { showToast(err.message, 'error'); } } }));
els.confirmCancel.addEventListener('click', closeConfirmation); els.confirmModal.addEventListener('click', (e) => { if (e.target === els.confirmModal) closeConfirmation(); });
els.confirmAccept.addEventListener('click', async () => { const action = state.confirmAction; closeConfirmation(); if (action) await action(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeConfirmation(); closeMobileNav(); } });

function connectEvents() {
  const source = new EventSource('/api/events');
  source.addEventListener('status', (event) => renderStatus(JSON.parse(event.data)));
  source.addEventListener('campaign', async (event) => { const payload = JSON.parse(event.data); const index = state.campaigns.findIndex((c) => c.id === payload.campaignId); if (index >= 0) state.campaigns[index] = payload.summary; else state.campaigns.unshift(payload.summary); renderDashboard(); renderHistory(); const option = Array.from(els.campaignSelect.options).find((item) => item.value === payload.campaignId); if (option) option.textContent = `${payload.summary.name} · ${payload.summary.status}`; else { const item = document.createElement('option'); item.value = payload.campaignId; item.textContent = `${payload.summary.name} · ${payload.summary.status}`; els.campaignSelect.prepend(item); } if (state.selectedCampaignId === payload.campaignId) await loadCampaignDetail(payload.campaignId); });
  source.addEventListener('campaignDeleted', () => loadCampaigns().catch((err) => showToast(err.message, 'error')));
}

(async function init() {
  renderTemplatePreview(); renderDashboard();
  els.recentCampaignsBody.innerHTML = '<tr class="empty-row"><td colspan="7">Loading campaigns…</td></tr>'; els.historyBody.innerHTML = '<tr class="empty-row"><td colspan="7">Loading campaigns…</td></tr>';
  try { const [status] = await Promise.all([apiJson('/api/status'), loadCampaigns()]); renderStatus(status); connectEvents(); }
  catch (err) { showToast(`Could not load the workspace: ${err.message}`, 'error'); }
})();
