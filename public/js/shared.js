window.WAManager = (() => {
  const SIDEBAR_STORAGE_KEY = 'wa_sidebar_collapsed';
  const FLASH_TOAST_KEY = 'wa_flash_toast';

  const state = {
    whatsapp: { status: 'initializing', qrDataUrl: null, account: null, activeCampaignId: null },
    confirmAction: null,
  };

  const $ = (id) => document.getElementById(id);

  const escapeHtml = (value) =>
    String(value ?? '').replace(/[&<>'"]/g, (ch) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[ch]
    ));

  const number = (value) => new Intl.NumberFormat().format(Number(value) || 0);
  const pct = (part, total) => (total ? `${Math.round((part / total) * 100)}%` : '0%');
  const successfulCount = (stats = {}) => (stats.sent || 0) + (stats.delivered || 0) + (stats.read || 0);
  const deliveredCount = (stats = {}) => (stats.delivered || 0) + (stats.read || 0);

  async function apiJson(url, options = {}) {
    const response = await fetch(url, options);
    if (response.status === 401) {
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.assign(`/login?next=${next}`);
      throw new Error('Authentication required.');
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
    return data;
  }

  function showToast(message, type = 'success') {
    const toastRegion = $('toastRegion');
    if (!toastRegion) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    toastRegion.appendChild(toast);
    window.setTimeout(() => toast.remove(), 4800);
  }

  function setFlashToast(message, type = 'success') {
    try {
      sessionStorage.setItem(FLASH_TOAST_KEY, JSON.stringify({ message, type }));
    } catch {
      // Ignore storage failures
    }
  }

  function consumeFlashToast() {
    try {
      const raw = sessionStorage.getItem(FLASH_TOAST_KEY);
      if (!raw) return;
      sessionStorage.removeItem(FLASH_TOAST_KEY);
      const parsed = JSON.parse(raw);
      if (parsed?.message) showToast(parsed.message, parsed.type || 'success');
    } catch {
      // Ignore storage failures
    }
  }

  function askConfirmation({ title, message, confirmLabel = 'Confirm', onConfirm }) {
    const modal = $('confirmModal');
    if (!modal) return;
    $('confirmTitle').textContent = title;
    $('confirmMessage').textContent = message;
    const acceptBtn = $('confirmAccept');
    acceptBtn.textContent = confirmLabel;
    state.confirmAction = onConfirm;
    modal.hidden = false;
    acceptBtn.focus();
  }

  function closeConfirmation() {
    const modal = $('confirmModal');
    if (modal) modal.hidden = true;
    state.confirmAction = null;
  }

  function formatDate(iso, short = false) {
    if (!iso) return '—';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleDateString(
      [],
      short ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' }
    );
  }

  function formatTime(iso) {
    if (!iso) return '—';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function formatBytes(bytes) {
    if (!bytes) return '0 KB';
    return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
  }

  function iconUse(id) {
    return `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
  }

  function badge(status) {
    return `<span class="badge badge-${escapeHtml(status)}">${escapeHtml(status)}</span>`;
  }

  function isConversationPaused(convo) {
    if (!convo) return false;
    if (convo.aiPaused) return true;
    if (convo.aiPausedUntil) {
      const t = new Date(convo.aiPausedUntil).getTime();
      if (!Number.isNaN(t) && t > Date.now()) return true;
    }
    return false;
  }

  function sortConversationsByPriority(list) {
    const rank = (c) => {
      if (c.needsHuman) return 0;
      if (c.leadStage === 'ready_to_register') return 1;
      if (c.leadStage === 'interested') return 2;
      return 3;
    };
    return (list || []).slice().sort((a, b) => {
      const rDiff = rank(a) - rank(b);
      if (rDiff !== 0) return rDiff;
      return new Date(b.lastMessageAt || b.updatedAt || 0) - new Date(a.lastMessageAt || a.updatedAt || 0);
    });
  }

  function getConversationSummary(convo) {
    if (convo?.summary && convo.summary.trim()) return convo.summary.trim();
    const lastUser = [...(convo?.messages || [])].reverse().find((m) => m.role === 'user');
    return lastUser ? lastUser.text : 'No messages yet';
  }

  function getConditionBadge(convo) {
    const labels = {
      needs_human: 'Needs human',
      ready_to_register: 'Ready to register',
      interested: 'Interested',
      inquiring: 'Inquiring',
      new: 'New',
      dismissed: 'Dismissed',
    };
    const key = convo?.needsHuman ? 'needs_human' : convo?.leadStage || 'new';
    const label = labels[key] || key;
    const pausedHtml = isConversationPaused(convo) ? ' <span class="tag-pill">AI Paused</span>' : '';
    const reasonHtml =
      convo?.needsHuman && convo?.needsHumanReason
        ? `<div class="subtle" style="font-size:0.74rem;color:#b45309;margin-top:3px;">${escapeHtml(convo.needsHumanReason)}</div>`
        : '';
    return `<span class="badge badge-${escapeHtml(key)}">${escapeHtml(label)}</span>${pausedHtml}${reasonHtml}`;
  }

  function campaignRow(c, compact = false) {
    const detailsHref = `/monitor?campaign=${encodeURIComponent(c.id)}`;
    const iconTone = c.status ? ` is-${escapeHtml(c.status)}` : '';
    const middleCells = compact
      ? `<td>${badge(c.status)}</td><td class="num">${number(c.stats.total)}</td><td class="num">${number(deliveredCount(c.stats))}</td><td class="num">${number(c.stats.read)}</td><td>${formatDate(c.createdAt, true)}</td>`
      : `<td>${formatDate(c.createdAt)}</td><td class="num">${number(c.stats.total)}</td><td class="num">${number(deliveredCount(c.stats))}</td><td class="num">${number(c.stats.failed)}</td><td>${badge(c.status)}</td>`;

    return `<tr><td><div class="campaign-cell"><span class="campaign-cell-icon${iconTone}">${iconUse('i-campaign')}</span><div><strong>${escapeHtml(c.name)}</strong><span>${escapeHtml((c.template || 'Photo campaign').slice(0, 48))}</span></div></div></td>${middleCells}<td class="actions-col"><a class="table-action" href="${detailsHref}"><span>View details</span>${iconUse('i-arrow-right')}</a></td></tr>`;
  }

  function openMobileNav() {
    document.body.classList.add('mobile-nav-open');
    const scrim = $('sidebarScrim');
    const mobileMenuBtn = $('mobileMenuBtn');
    if (scrim) scrim.hidden = false;
    if (mobileMenuBtn) mobileMenuBtn.setAttribute('aria-expanded', 'true');
  }

  function closeMobileNav() {
    document.body.classList.remove('mobile-nav-open');
    const scrim = $('sidebarScrim');
    const mobileMenuBtn = $('mobileMenuBtn');
    if (scrim) scrim.hidden = true;
    if (mobileMenuBtn) mobileMenuBtn.setAttribute('aria-expanded', 'false');
  }

  function renderStatus(snapshot, onStatusHook) {
    state.whatsapp = snapshot;
    const labels = {
      initializing: 'Connecting',
      qr: 'Scan QR code',
      authenticated: 'Authenticating',
      ready: 'Connected',
      disconnected: 'Disconnected',
      auth_failure: 'Connection error',
    };

    const connectionPill = $('connectionPill');
    const connectionText = $('connectionText');
    if (connectionPill && connectionText) {
      const labelText = labels[snapshot.status] || snapshot.status;
      connectionPill.className = `connection-pill status-${snapshot.status}`;
      connectionText.textContent = labelText;
      connectionPill.title = `WhatsApp status: ${labelText}`;
      connectionPill.setAttribute('aria-label', `WhatsApp status: ${labelText}`);
    }

    const accountBlock = $('accountBlock');
    if (accountBlock) {
      const account = snapshot.account;
      if (account && (account.pushname || account.number)) {
        $('accountName').textContent = account.pushname || 'WhatsApp';
        $('accountLabel').textContent = account.number ? `+${account.number}` : 'Connected account';
        $('accountAvatar').textContent = (account.pushname || 'WA').slice(0, 2).toUpperCase();
        accountBlock.hidden = false;
      } else {
        accountBlock.hidden = true;
      }
    }

    const qrBanner = $('qrBanner');
    const qrImage = $('qrImage');
    if (qrBanner && qrImage) {
      if (snapshot.status === 'qr' && snapshot.qrDataUrl) {
        qrImage.src = snapshot.qrDataUrl;
        qrBanner.hidden = false;
      } else {
        qrBanner.hidden = true;
      }
    }

    if (typeof onStatusHook === 'function') {
      onStatusHook(snapshot);
    }
  }

  function restoreSidebarPreference() {
    try {
      if (localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true') {
        document.body.classList.add('sidebar-collapsed');
      }
    } catch {
      // Ignore storage failures
    }
  }

  function bindShellControls() {
    const sidebarCollapse = $('sidebarCollapse');
    if (sidebarCollapse) {
      sidebarCollapse.addEventListener('click', () => {
        const collapsed = document.body.classList.toggle('sidebar-collapsed');
        try {
          localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? 'true' : 'false');
        } catch {
          // Ignore storage failures
        }
      });
    }

    const mobileMenuBtn = $('mobileMenuBtn');
    const sidebar = $('sidebar');
    const sidebarScrim = $('sidebarScrim');
    if (mobileMenuBtn && sidebarScrim) {
      mobileMenuBtn.setAttribute('aria-expanded', 'false');
      mobileMenuBtn.addEventListener('click', openMobileNav);
      sidebarScrim.addEventListener('click', closeMobileNav);
    }

    if (sidebar) {
      const brand = sidebar.querySelector('.brand');
      if (brand && !$('sidebarClose')) {
        const closeBtn = document.createElement('button');
        closeBtn.id = 'sidebarClose';
        closeBtn.className = 'icon-btn sidebar-close';
        closeBtn.type = 'button';
        closeBtn.setAttribute('aria-label', 'Close navigation');
        closeBtn.title = 'Close navigation';
        closeBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
        closeBtn.addEventListener('click', () => {
          closeMobileNav();
          if (mobileMenuBtn) mobileMenuBtn.focus();
        });
        brand.appendChild(closeBtn);
      }

      sidebar.querySelectorAll('.nav-item').forEach((item) => {
        item.addEventListener('click', () => {
          if (window.innerWidth <= 780) closeMobileNav();
        });
      });

      const mobileQuery = window.matchMedia('(max-width: 780px)');
      const handleViewportChange = (e) => {
        if (!e.matches) closeMobileNav();
      };
      if (mobileQuery.addEventListener) mobileQuery.addEventListener('change', handleViewportChange);
      else if (mobileQuery.addListener) mobileQuery.addListener(handleViewportChange);
    }

    const restartBtn = $('restartBtn');
    if (restartBtn) {
      restartBtn.addEventListener('click', async () => {
        restartBtn.disabled = true;
        try {
          await apiJson('/api/whatsapp/restart', { method: 'POST' });
          showToast('WhatsApp session is restarting.');
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          restartBtn.disabled = false;
        }
      });
    }

    const logoutBtn = $('logoutBtn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', () => {
        askConfirmation({
          title: 'Log out of WhatsApp?',
          message: 'The saved WhatsApp session will be cleared and you will need to scan a new QR code.',
          confirmLabel: 'Log out',
          onConfirm: async () => {
            try {
              await apiJson('/api/whatsapp/logout', { method: 'POST' });
              showToast('Logged out. Scan the new QR code to reconnect.');
            } catch (err) {
              showToast(err.message, 'error');
            }
          },
        });
      });
    }

    const adminSidebar = $('sidebar');
    if (adminSidebar && !$('appSignOutBtn')) {
      const signOutBtn = document.createElement('button');
      signOutBtn.id = 'appSignOutBtn';
      signOutBtn.type = 'button';
      signOutBtn.className = 'nav-item sidebar-logout-btn';
      signOutBtn.dataset.tooltip = 'Admin logout';
      signOutBtn.setAttribute('aria-label', 'Log out of admin session');
      signOutBtn.innerHTML = `${iconUse('i-logout')}<span>Log out</span>`;
      signOutBtn.addEventListener('click', () => {
        askConfirmation({
          title: 'Sign out of WAManager?',
          message: 'Your admin session will end and you will be returned to the sign-in screen.',
          confirmLabel: 'Sign out',
          onConfirm: async () => {
            try {
              await fetch('/api/auth/logout', { method: 'POST' });
            } finally {
              window.location.assign('/login');
            }
          },
        });
      });
      const sidebarFoot = adminSidebar.querySelector('.sidebar-foot');
      if (sidebarFoot) {
        adminSidebar.insertBefore(signOutBtn, sidebarFoot);
      } else {
        adminSidebar.appendChild(signOutBtn);
      }
    }

    const confirmCancel = $('confirmCancel');
    const confirmModal = $('confirmModal');
    const confirmAccept = $('confirmAccept');
    if (confirmCancel) confirmCancel.addEventListener('click', closeConfirmation);
    if (confirmModal) {
      confirmModal.addEventListener('click', (e) => {
        if (e.target === confirmModal) closeConfirmation();
      });
    }
    if (confirmAccept) {
      confirmAccept.addEventListener('click', async () => {
        const action = state.confirmAction;
        closeConfirmation();
        if (action) await action();
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeConfirmation();
        closeMobileNav();
      }
    });
  }

  function connectEvents({ onStatus, onCampaign, onCampaignDeleted, onAiConversation, onAiConfig } = {}) {
    const source = new EventSource('/api/events');
    source.addEventListener('status', (event) => {
      renderStatus(JSON.parse(event.data), onStatus);
    });
    if (typeof onCampaign === 'function') {
      source.addEventListener('campaign', (event) => {
        onCampaign(JSON.parse(event.data));
      });
    }
    if (typeof onCampaignDeleted === 'function') {
      source.addEventListener('campaignDeleted', (event) => {
        onCampaignDeleted(JSON.parse(event.data));
      });
    }
    if (typeof onAiConversation === 'function') {
      source.addEventListener('aiConversation', (event) => {
        onAiConversation(JSON.parse(event.data));
      });
    }
    if (typeof onAiConfig === 'function') {
      source.addEventListener('aiConfig', (event) => {
        onAiConfig(JSON.parse(event.data));
      });
    }
    return source;
  }

  async function initShared(handlers = {}) {
    restoreSidebarPreference();
    bindShellControls();
    consumeFlashToast();

    try {
      const status = await apiJson('/api/status');
      renderStatus(status, handlers.onStatus);
    } catch (err) {
      showToast(`Could not load session status: ${err.message}`, 'error');
    }

    connectEvents(handlers);
  }

  return {
    state,
    $,
    escapeHtml,
    number,
    pct,
    successfulCount,
    deliveredCount,
    apiJson,
    showToast,
    setFlashToast,
    askConfirmation,
    closeConfirmation,
    formatDate,
    formatTime,
    formatBytes,
    iconUse,
    badge,
    isConversationPaused,
    sortConversationsByPriority,
    getConversationSummary,
    getConditionBadge,
    campaignRow,
    initShared,
  };
})();
