(() => {
  const {
    $,
    escapeHtml,
    formatTime,
    apiJson,
    showToast,
    askConfirmation,
    badge,
    isConversationPaused,
    sortConversationsByPriority,
    getConversationSummary,
    getConditionBadge,
    initShared,
  } = window.WAManager;

  const COURSE_OUTLINE_TEMPLATE = `INTAKE STATUS: May 2026 Intake Open (Registration Deadline: ...)
DURATION & SCHEDULE:
- Duration: ...
- Schedule: Weekday / Weekend / Online options

ENTRY REQUIREMENTS:
- ...

COURSE MODULES & PRACTICAL TRAINING:
- ...

FEES & PAYMENT STRUCTURE:
- Course Fee: ...
- Registration Fee: ... (state if separate or included)
- Certificate / Exam Fee: ...
- Total Payable: ...
- Installment Plan: ...

AWARDING BODY & RECOGNITION:
- ...

CAREER OPPORTUNITIES:
- ...

REGISTRATION STEPS & REQUIRED DOCUMENTS:
- ...

NEEDS STAFF CONFIRMATION (DO NOT GUESS):
- ...`;

  const state = {
    config: null,
    providerStatuses: {},
    draftProviders: [],
    editingProviderIds: new Set(),
    providerTestResults: {},
    courses: [],
    conversations: [],
    editingCourseId: null,
    selectedChatId: null,
    simHistory: [],
  };

  // --- Tabs ---
  function switchTab(target) {
    let activeBtn = null;
    document.querySelectorAll('.ai-tab-btn').forEach((b) => {
      const isMatch = b.dataset.tab === target;
      b.classList.toggle('is-active', isMatch);
      if (isMatch) activeBtn = b;
    });
    document.querySelectorAll('.ai-tab-panel').forEach((panel) => {
      panel.hidden = panel.id !== `tab-${target}`;
    });
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }

  document.querySelectorAll('.ai-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // --- Master Auto-Reply Switch ---
  const masterCard = $('masterAutoReplyCard');
  const masterToggle = $('masterAutoReplyToggle');
  const masterLabel = $('masterAutoReplyLabel');

  function renderMasterSwitch() {
    const enabled = Boolean(state.config?.enabled);
    masterToggle.checked = enabled;
    if (masterCard) masterCard.classList.toggle('is-enabled', enabled);
    masterLabel.textContent = enabled ? 'Active · ON' : 'Inactive · OFF';
  }

  masterToggle.addEventListener('change', async () => {
    const wantEnabled = masterToggle.checked;
    if (wantEnabled && !state.config?.hasApiKey) {
      renderMasterSwitch();
      showToast('Add and save at least one enabled AI API provider in "AI APIs & Failover" first.', 'error');
      return;
    }
    try {
      const res = await apiJson('/api/ai/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: wantEnabled }),
      });
      state.config = res.config;
      renderMasterSwitch();
      showToast(wantEnabled ? 'AI Auto-Reply is now ON.' : 'AI Auto-Reply turned OFF.');
    } catch (err) {
      renderMasterSwitch();
      showToast(err.message, 'error');
    }
  });

  // --- Courses Tab ---
  const courseEls = {
    formTitle: $('courseFormTitle'),
    form: $('courseForm'),
    titleInput: $('courseTitleInput'),
    statusSelect: $('courseStatusSelect'),
    detailsInput: $('courseDetailsInput'),
    brochureInput: $('courseBrochureInput'),
    existingBrochureRow: $('existingBrochureRow'),
    existingBrochureLink: $('existingBrochureLink'),
    removeBrochureCheck: $('removeBrochureCheck'),
    cancelBtn: $('cancelCourseEditBtn'),
    saveBtn: $('saveCourseBtn'),
    searchInput: $('courseSearchInput'),
    filterSelect: $('courseFilterSelect'),
    list: $('coursesList'),
    openBadge: $('openCoursesBadge'),
  };

  $('insertCourseTemplateBtn').addEventListener('click', () => {
    if (courseEls.detailsInput.value.trim() && !confirm('Replace current course text with the outline template?')) {
      return;
    }
    courseEls.detailsInput.value = COURSE_OUTLINE_TEMPLATE;
    courseEls.detailsInput.focus();
  });

  function resetCourseForm() {
    state.editingCourseId = null;
    courseEls.formTitle.textContent = 'Add course details';
    courseEls.saveBtn.textContent = 'Save course';
    courseEls.cancelBtn.hidden = true;
    courseEls.form.reset();
    courseEls.existingBrochureRow.hidden = true;
    courseEls.removeBrochureCheck.checked = false;
  }

  function startEditCourse(course) {
    state.editingCourseId = course.id;
    courseEls.formTitle.textContent = 'Edit course details';
    courseEls.saveBtn.textContent = 'Update course';
    courseEls.cancelBtn.hidden = false;
    courseEls.titleInput.value = course.title;
    courseEls.statusSelect.value = course.status || 'open';
    courseEls.detailsInput.value = course.details;
    courseEls.brochureInput.value = '';
    courseEls.removeBrochureCheck.checked = false;
    if (course.brochure?.url) {
      courseEls.existingBrochureLink.href = course.brochure.url;
      courseEls.existingBrochureLink.textContent = course.brochure.originalName || 'View current brochure';
      courseEls.existingBrochureRow.hidden = false;
    } else {
      courseEls.existingBrochureRow.hidden = true;
    }
    courseEls.titleInput.focus();
  }

  function renderCourses() {
    const openCount = state.courses.filter((c) => c.status === 'open').length;
    const upcomingCount = state.courses.filter((c) => c.status === 'upcoming').length;
    const closedCount = state.courses.filter((c) => c.status === 'closed').length;
    courseEls.openBadge.textContent = `${openCount + upcomingCount} active`;

    const miniStats = $('coursesMiniStats');
    if (miniStats) {
      miniStats.innerHTML = [
        `<span class="courses-stat-pill is-open"><strong>${openCount}</strong> Open</span>`,
        `<span class="courses-stat-pill is-upcoming"><strong>${upcomingCount}</strong> Upcoming</span>`,
        `<span class="courses-stat-pill is-closed"><strong>${closedCount}</strong> Closed</span>`,
      ].join('');
    }

    const query = courseEls.searchInput.value.trim().toLowerCase();
    const statusFilter = courseEls.filterSelect.value;

    const filtered = state.courses.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!query) return true;
      return c.title.toLowerCase().includes(query) || c.details.toLowerCase().includes(query);
    });

    if (!filtered.length) {
      courseEls.list.innerHTML = state.courses.length
        ? '<div class="library-empty">No courses match your filter.</div>'
        : '<div class="library-empty">No courses added yet. Add your currently open courses as plain text on the left.</div>';
      return;
    }

    courseEls.list.innerHTML = filtered
      .map((c) => {
        const brochureHtml = c.brochure?.url
          ? `<a class="tag-pill courses-brochure-pill" href="${escapeHtml(c.brochure.url)}" target="_blank" rel="noopener">Brochure attached</a>`
          : '';
        const nextStatus = c.status === 'closed' ? 'open' : 'closed';
        const toggleLabel = c.status === 'closed' ? 'Mark Open' : 'Mark Closed';
        const safeStatus = ['open', 'upcoming', 'closed'].includes(c.status) ? c.status : 'open';
        return `
          <article class="library-item course-card-item is-${safeStatus}">
            <div class="library-item-head course-card-head">
              <div class="course-card-title-wrap">
                <h4>${escapeHtml(c.title)} ${badge(c.status)}</h4>
                <span class="subtle course-card-updated">Updated ${formatTime(c.updatedAt || c.createdAt)}</span>
              </div>
              <div class="library-item-actions course-card-actions">
                <button class="btn btn-secondary btn-sm" type="button" data-action="toggle-status" data-next="${nextStatus}" data-id="${escapeHtml(c.id)}">${toggleLabel}</button>
                <button class="btn btn-secondary btn-sm" type="button" data-action="edit" data-id="${escapeHtml(c.id)}">Edit</button>
                <button class="icon-btn danger-icon" type="button" data-action="delete" data-id="${escapeHtml(c.id)}" title="Delete course"><svg><use href="#i-trash"/></svg></button>
              </div>
            </div>
            <p class="library-item-preview course-card-preview">${escapeHtml(c.details)}</p>
            ${brochureHtml ? `<div class="library-tags course-card-tags">${brochureHtml}</div>` : ''}
          </article>
        `;
      })
      .join('');
  }

  async function loadCourses() {
    const res = await apiJson('/api/ai/courses');
    state.courses = res.courses || [];
    renderCourses();
  }

  courseEls.cancelBtn.addEventListener('click', resetCourseForm);
  courseEls.searchInput.addEventListener('input', renderCourses);
  courseEls.filterSelect.addEventListener('change', renderCourses);

  courseEls.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const formData = new FormData();
    formData.append('title', courseEls.titleInput.value.trim());
    formData.append('status', courseEls.statusSelect.value);
    formData.append('details', courseEls.detailsInput.value.trim());
    if (courseEls.brochureInput.files?.[0]) {
      formData.append('brochure', courseEls.brochureInput.files[0]);
    }
    if (state.editingCourseId && courseEls.removeBrochureCheck.checked) {
      formData.append('removeBrochure', 'true');
    }

    courseEls.saveBtn.disabled = true;
    try {
      const url = state.editingCourseId ? `/api/ai/courses/${state.editingCourseId}` : '/api/ai/courses';
      const method = state.editingCourseId ? 'PUT' : 'POST';
      await apiJson(url, { method, body: formData });
      showToast(state.editingCourseId ? 'Course updated.' : 'Course added to knowledge base.');
      resetCourseForm();
      await loadCourses();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      courseEls.saveBtn.disabled = false;
    }
  });

  courseEls.list.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    const action = btn.dataset.action;
    const course = state.courses.find((c) => c.id === id);
    if (!course) return;

    if (action === 'edit') {
      startEditCourse(course);
    } else if (action === 'toggle-status') {
      try {
        await apiJson(`/api/ai/courses/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: btn.dataset.next }),
        });
        await loadCourses();
        showToast(`“${course.title}” marked as ${btn.dataset.next}.`);
      } catch (err) {
        showToast(err.message, 'error');
      }
    } else if (action === 'delete') {
      askConfirmation({
        title: 'Delete course?',
        message: `“${course.title}” will be removed from the AI knowledge base.`,
        confirmLabel: 'Delete course',
        onConfirm: async () => {
          try {
            await apiJson(`/api/ai/courses/${id}`, { method: 'DELETE' });
            if (state.editingCourseId === id) resetCourseForm();
            await loadCourses();
            showToast('Course deleted.');
          } catch (err) {
            showToast(err.message, 'error');
          }
        },
      });
    }
  });

  // --- Lead Summary Table Tab ---
  const summaryEls = {
    countBadge: $('summaryCountBadge'),
    kpiTotal: $('summaryKpiTotal'),
    kpiNeedsHuman: $('summaryKpiNeedsHuman'),
    kpiHot: $('summaryKpiHot'),
    kpiPaused: $('summaryKpiPaused'),
    searchInput: $('summarySearchInput'),
    conditionFilter: $('summaryConditionFilter'),
    exportPdfBtn: $('exportSummaryPdfBtn'),
    tableBody: $('aiSummaryTableBody'),
  };

  function updateSummaryExportHref() {
    if (!summaryEls.exportPdfBtn) return;
    const params = new URLSearchParams();
    const q = summaryEls.searchInput.value.trim();
    const condition = summaryEls.conditionFilter.value;
    if (q) params.set('q', q);
    if (condition && condition !== 'all') params.set('condition', condition);
    const qs = params.toString();
    summaryEls.exportPdfBtn.href = qs
      ? `/api/ai/conversations/export-pdf?${qs}`
      : '/api/ai/conversations/export-pdf';
  }

  function renderSummaryTable() {
    updateSummaryExportHref();
    summaryEls.countBadge.textContent = String(state.conversations.length);
    const query = summaryEls.searchInput.value.trim().toLowerCase();
    const filter = summaryEls.conditionFilter.value;

    const filtered = sortConversationsByPriority(state.conversations).filter((c) => {
      const paused = isConversationPaused(c);
      if (filter === 'needs_human' && !c.needsHuman) return false;
      if (filter === 'paused' && !paused) return false;
      if (
        filter !== 'all' &&
        filter !== 'needs_human' &&
        filter !== 'paused' &&
        (c.leadStage || 'new') !== filter
      ) {
        return false;
      }
      if (!query) return true;
      const hay = [
        c.name,
        c.phone,
        c.interestedCourse,
        getConversationSummary(c),
        c.needsHumanReason,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(query);
    });

    if (summaryEls.kpiTotal) summaryEls.kpiTotal.textContent = String(state.conversations.length);
    if (summaryEls.kpiNeedsHuman) {
      summaryEls.kpiNeedsHuman.textContent = String(state.conversations.filter((c) => c.needsHuman).length);
    }
    if (summaryEls.kpiHot) {
      summaryEls.kpiHot.textContent = String(
        state.conversations.filter(
          (c) => c.leadStage === 'interested' || c.leadStage === 'ready_to_register'
        ).length
      );
    }
    if (summaryEls.kpiPaused) {
      summaryEls.kpiPaused.textContent = String(
        state.conversations.filter((c) => isConversationPaused(c)).length
      );
    }

    if (!filtered.length) {
      summaryEls.tableBody.innerHTML = state.conversations.length
        ? '<tr class="empty-row"><td colspan="6">No student conversations match your filter.</td></tr>'
        : '<tr class="empty-row"><td colspan="6">No WhatsApp inquiries yet. Incoming student messages and bot replies will appear here automatically.</td></tr>';
      return;
    }

    summaryEls.tableBody.innerHTML = filtered
      .map((c) => {
        const paused = isConversationPaused(c);
        const msgCount = (c.messages || []).length;
        const summaryText = getConversationSummary(c);
        const botReplyText = c.lastAiReplyAt
          ? formatTime(c.lastAiReplyAt)
          : 'Waiting / No AI reply';
        const campaignTag = c.campaignContext
          ? '<span class="tag-pill summary-campaign-tag">Campaign</span>'
          : '';
        const resolveBtn = c.needsHuman
          ? `<button class="btn btn-primary btn-sm" type="button" data-summary-action="resolve" data-chat-id="${escapeHtml(c.chatId)}">Mark handled</button>`
          : '';
        const pauseBtnLabel = paused ? 'Resume' : 'Pause';
        const displayName = c.name || c.phone || c.chatId;
        const initials = String(displayName)
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((w) => w[0] || '')
          .join('')
          .toUpperCase() || 'ST';

        return `
          <tr class="${c.needsHuman ? 'is-needs-human' : ''}">
            <td data-label="Student">
              <div class="summary-student-cell">
                <span class="summary-avatar${c.needsHuman ? ' is-alert' : ''}" aria-hidden="true">${escapeHtml(initials)}</span>
                <div class="summary-student-info">
                  <div class="summary-student-name"><strong>${escapeHtml(displayName)}</strong>${campaignTag}</div>
                  <div class="summary-student-phone">+${escapeHtml(c.phone || '')}</div>
                </div>
              </div>
            </td>
            <td data-label="Course">
              <span class="summary-course-pill">${escapeHtml(c.interestedCourse || 'General')}</span>
            </td>
            <td data-label="Chat Summary" class="summary-text-col">
              <div class="summary-text-main">${escapeHtml(summaryText)}</div>
              <div class="summary-msg-count">${msgCount} message${msgCount === 1 ? '' : 's'}</div>
            </td>
            <td data-label="Bot Reply">
              <div class="summary-reply-time">${escapeHtml(botReplyText)}</div>
              <div class="summary-last-active">Active ${formatTime(c.lastMessageAt)}</div>
            </td>
            <td data-label="Condition">${getConditionBadge(c)}</td>
            <td data-label="Actions" class="actions-col">
              <div class="library-item-actions summary-row-actions">
                ${resolveBtn}
                <button class="btn btn-secondary btn-sm" type="button" data-summary-action="open" data-chat-id="${escapeHtml(c.chatId)}">View chat</button>
                <button class="btn btn-secondary btn-sm" type="button" data-summary-action="toggle-pause" data-chat-id="${escapeHtml(c.chatId)}">${pauseBtnLabel}</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  summaryEls.searchInput.addEventListener('input', renderSummaryTable);
  summaryEls.conditionFilter.addEventListener('change', renderSummaryTable);

  summaryEls.tableBody.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-summary-action]');
    if (!btn) return;
    const chatId = btn.dataset.chatId;
    const action = btn.dataset.summaryAction;
    const convo = state.conversations.find((c) => c.chatId === chatId);
    if (!convo) return;

    if (action === 'open') {
      state.selectedChatId = chatId;
      if (inboxEls.shell) inboxEls.shell.dataset.mobileView = 'thread';
      renderInboxList();
      renderSelectedThread();
      switchTab('inbox');
    } else if (action === 'resolve') {
      try {
        const res = await apiJson(`/api/ai/conversations/${encodeURIComponent(chatId)}/resolve`, {
          method: 'POST',
        });
        upsertLocalConvo(res.conversation);
        showToast('Marked as handled.');
      } catch (err) {
        showToast(err.message, 'error');
      }
    } else if (action === 'toggle-pause') {
      const paused = isConversationPaused(convo);
      const endpoint = paused ? 'resume' : 'pause';
      try {
        const res = await apiJson(`/api/ai/conversations/${encodeURIComponent(chatId)}/${endpoint}`, {
          method: 'POST',
        });
        upsertLocalConvo(res.conversation);
        showToast(paused ? 'AI resumed for this student.' : 'AI paused for this student.');
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  // --- Live Inbox Tab ---
  const inboxEls = {
    shell: $('aiChatShell'),
    backBtn: $('inboxBackBtn'),
    searchInput: $('inboxSearchInput'),
    list: $('inboxList'),
    alertBadge: $('inboxAlertBadge'),
    emptyState: $('inboxEmptyState'),
    threadWrap: $('inboxThreadWrap'),
    threadAvatar: $('threadAvatar'),
    threadTitle: $('threadTitle'),
    threadMeta: $('threadMeta'),
    threadAlertNote: $('threadAlertNote'),
    threadMessages: $('threadMessages'),
    resolveChatBtn: $('resolveChatBtn'),
    togglePauseBtn: $('togglePauseChatBtn'),
    deleteChatBtn: $('deleteChatBtn'),
    manualReplyForm: $('manualReplyForm'),
    manualReplyInput: $('manualReplyInput'),
    manualReplyBtn: $('manualReplyBtn'),
  };

  /** Format WhatsApp *bold* and _italic_ safely after escaping HTML. */
  function formatWhatsAppText(text) {
    return escapeHtml(text)
      .replace(/\*([^*\n]+)\*/g, '<strong>$1</strong>')
      .replace(/(^|[\s(])_([^_\n]+)_/g, '$1<em>$2</em>');
  }

  function getInitials(name, phone) {
    const clean = String(name || '').trim();
    if (clean) {
      const parts = clean.split(/\s+/).filter(Boolean);
      const chars = parts.length >= 2 ? parts[0][0] + parts[1][0] : clean.slice(0, 2);
      const upper = chars.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (upper) return upper;
    }
    const digits = String(phone || '').replace(/\D/g, '');
    return digits ? digits.slice(-2) : 'ST';
  }

  function renderBubbleHtml({ role, source, text, timestamp, customSender }) {
    const cls = role === 'user' ? 'is-user' : source === 'manual' ? 'is-manual' : 'is-assistant';
    const who =
      customSender ||
      (role === 'user' ? 'Student' : source === 'manual' ? 'Staff (Manual)' : 'AI Ambassador');
    const timeText = timestamp ? formatTime(timestamp) : '';
    const checkHtml = role !== 'user' ? '<span class="ai-bubble-checks" aria-hidden="true">✓✓</span>' : '';
    return `
      <div class="ai-bubble ${cls}">
        <div class="ai-bubble-body">${formatWhatsAppText(text)}</div>
        <div class="ai-bubble-meta">
          <span class="ai-bubble-sender">${escapeHtml(who)}</span>
          <span class="ai-bubble-time">${escapeHtml(timeText)}${checkHtml}</span>
        </div>
      </div>
    `;
  }

  function renderInboxList() {
    const alertCount = state.conversations.filter((c) => c.needsHuman).length;
    inboxEls.alertBadge.textContent = alertCount ? `${alertCount} need staff` : String(state.conversations.length);
    inboxEls.alertBadge.classList.toggle('is-alert', alertCount > 0);

    const query = (inboxEls.searchInput?.value || '').trim().toLowerCase();
    const list = sortConversationsByPriority(state.conversations).filter((c) => {
      if (!query) return true;
      const lastMsg = c.messages?.[c.messages.length - 1];
      return [c.name, c.phone, c.interestedCourse, lastMsg?.text]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(query);
    });

    if (!list.length) {
      inboxEls.list.innerHTML = state.conversations.length
        ? '<div class="library-empty">No inquiries match your search.</div>'
        : '<div class="library-empty">No incoming WhatsApp inquiries tracked yet.</div>';
      return;
    }

    inboxEls.list.innerHTML = list
      .map((c) => {
        const lastMsg = c.messages?.[c.messages.length - 1];
        const preview = lastMsg ? lastMsg.text : 'No messages';
        const selected = state.selectedChatId === c.chatId ? 'is-selected' : '';
        const paused = isConversationPaused(c);
        const initials = getInitials(c.name, c.phone);
        return `
          <button class="ai-chat-row ${selected}" type="button" data-chat-id="${escapeHtml(c.chatId)}">
            <span class="ai-chat-row-avatar${c.needsHuman ? ' is-alert' : ''}" aria-hidden="true">${escapeHtml(initials)}</span>
            <span class="ai-chat-row-main">
              <span class="ai-chat-row-top">
                <strong>${escapeHtml(c.name || c.phone || c.chatId)}</strong>
                ${c.needsHuman ? badge('needs_human') : badge(c.leadStage || 'new')}
              </span>
              <span class="ai-chat-row-preview">${escapeHtml(preview)}</span>
              <span class="ai-chat-row-sub">
                <span>+${escapeHtml(c.phone || '')}</span>
                <span>${paused ? 'AI Paused' : formatTime(c.lastMessageAt)}</span>
              </span>
            </span>
          </button>
        `;
      })
      .join('');
  }

  function renderSelectedThread() {
    const convo = state.conversations.find((c) => c.chatId === state.selectedChatId);
    if (!convo) {
      inboxEls.emptyState.hidden = false;
      inboxEls.threadWrap.hidden = true;
      return;
    }

    inboxEls.emptyState.hidden = true;
    inboxEls.threadWrap.hidden = false;

    const paused = isConversationPaused(convo);
    if (inboxEls.threadAvatar) {
      inboxEls.threadAvatar.textContent = getInitials(convo.name, convo.phone);
    }
    inboxEls.threadTitle.textContent = convo.name ? `${convo.name} (+${convo.phone})` : `+${convo.phone}`;
    inboxEls.threadMeta.innerHTML = [
      badge(convo.leadStage || 'new'),
      convo.interestedCourse ? `<span class="tag-pill">${escapeHtml(convo.interestedCourse)}</span>` : '',
      paused ? '<span class="tag-pill">AI Paused</span>' : '<span class="tag-pill">AI Active</span>',
      convo.campaignContext ? `<span class="tag-pill">Replied to Campaign</span>` : '',
    ]
      .filter(Boolean)
      .join('');

    if (convo.needsHuman) {
      inboxEls.threadAlertNote.textContent = `Staff attention suggested: ${convo.needsHumanReason || 'Student requested registration or confirmation'}`;
      inboxEls.threadAlertNote.hidden = false;
      inboxEls.resolveChatBtn.hidden = false;
    } else {
      inboxEls.threadAlertNote.hidden = true;
      inboxEls.resolveChatBtn.hidden = true;
    }

    inboxEls.togglePauseBtn.textContent = paused ? 'Resume AI' : 'Pause AI';

    inboxEls.threadMessages.innerHTML = (convo.messages || [])
      .map((m) => renderBubbleHtml(m))
      .join('');
    inboxEls.threadMessages.scrollTop = inboxEls.threadMessages.scrollHeight;
  }

  async function loadConversations() {
    const res = await apiJson('/api/ai/conversations');
    state.conversations = res.conversations || [];
    renderSummaryTable();
    renderInboxList();
    renderSelectedThread();
  }

  if (inboxEls.searchInput) {
    inboxEls.searchInput.addEventListener('input', renderInboxList);
  }

  if (inboxEls.backBtn) {
    inboxEls.backBtn.addEventListener('click', () => {
      if (inboxEls.shell) inboxEls.shell.dataset.mobileView = 'list';
    });
  }

  inboxEls.list.addEventListener('click', (e) => {
    const row = e.target.closest('button[data-chat-id]');
    if (!row) return;
    state.selectedChatId = row.dataset.chatId;
    if (inboxEls.shell) inboxEls.shell.dataset.mobileView = 'thread';
    renderInboxList();
    renderSelectedThread();
  });

  inboxEls.resolveChatBtn.addEventListener('click', async () => {
    const convo = state.conversations.find((c) => c.chatId === state.selectedChatId);
    if (!convo) return;
    try {
      const res = await apiJson(`/api/ai/conversations/${encodeURIComponent(convo.chatId)}/resolve`, {
        method: 'POST',
      });
      upsertLocalConvo(res.conversation);
      showToast('Marked as handled.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  inboxEls.togglePauseBtn.addEventListener('click', async () => {
    const convo = state.conversations.find((c) => c.chatId === state.selectedChatId);
    if (!convo) return;
    const paused = isConversationPaused(convo);
    const endpoint = paused ? 'resume' : 'pause';
    try {
      const res = await apiJson(`/api/ai/conversations/${encodeURIComponent(convo.chatId)}/${endpoint}`, {
        method: 'POST',
      });
      upsertLocalConvo(res.conversation);
      showToast(paused ? 'AI auto-reply resumed for this student.' : 'AI auto-reply paused for this student.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  inboxEls.deleteChatBtn.addEventListener('click', () => {
    const convo = state.conversations.find((c) => c.chatId === state.selectedChatId);
    if (!convo) return;
    askConfirmation({
      title: 'Delete conversation log?',
      message: `Remove stored AI conversation history for ${convo.name || convo.phone}?`,
      confirmLabel: 'Delete',
      onConfirm: async () => {
        await apiJson(`/api/ai/conversations/${encodeURIComponent(convo.chatId)}`, { method: 'DELETE' });
        state.selectedChatId = null;
        if (inboxEls.shell) inboxEls.shell.dataset.mobileView = 'list';
        await loadConversations();
        showToast('Conversation deleted.');
      },
    });
  });

  function autoResizeComposer(el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 110)}px`;
  }

  inboxEls.manualReplyInput.addEventListener('input', () => {
    autoResizeComposer(inboxEls.manualReplyInput);
  });

  inboxEls.manualReplyInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      inboxEls.manualReplyForm.requestSubmit();
    }
  });

  inboxEls.manualReplyForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.selectedChatId) return;
    const text = inboxEls.manualReplyInput.value.trim();
    if (!text) return;
    inboxEls.manualReplyBtn.disabled = true;
    try {
      const res = await apiJson(`/api/ai/conversations/${encodeURIComponent(state.selectedChatId)}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      inboxEls.manualReplyInput.value = '';
      autoResizeComposer(inboxEls.manualReplyInput);
      upsertLocalConvo(res.conversation);
      showToast('Manual WhatsApp reply sent (AI paused for this chat).');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      inboxEls.manualReplyBtn.disabled = false;
    }
  });

  function upsertLocalConvo(convo) {
    if (!convo) return;
    const idx = state.conversations.findIndex((c) => c.chatId === convo.chatId);
    if (idx === -1) state.conversations.unshift(convo);
    else state.conversations[idx] = convo;
    state.conversations.sort(
      (a, b) => new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0)
    );
    renderSummaryTable();
    renderInboxList();
    renderSelectedThread();
  }

  // --- Test Simulator Tab ---
  const simEls = {
    messages: $('simMessages'),
    debugMeta: $('simDebugMeta'),
    form: $('simForm'),
    input: $('simInput'),
    sendBtn: $('simSendBtn'),
    resetBtn: $('simResetBtn'),
  };

  function renderSimulator() {
    if (!state.simHistory.length) {
      simEls.messages.innerHTML =
        '<div class="library-empty">Send a test student message below (e.g. "Hi, what courses are open?" or "How much is the QS course?").</div>';
      simEls.debugMeta.textContent = '';
      return;
    }
    simEls.messages.innerHTML = state.simHistory
      .map((m) =>
        renderBubbleHtml({
          role: m.role,
          source: m.role === 'user' ? 'whatsapp' : 'ai',
          text: m.text,
          customSender: m.role === 'user' ? 'Simulated Student' : 'AI Ambassador',
        })
      )
      .join('');
    simEls.messages.scrollTop = simEls.messages.scrollHeight;
  }

  simEls.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      simEls.form.requestSubmit();
    }
  });

  simEls.resetBtn.addEventListener('click', () => {
    state.simHistory = [];
    renderSimulator();
  });

  document.querySelectorAll('[data-sim-prompt]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const promptText = chip.getAttribute('data-sim-prompt') || '';
      if (!promptText) return;
      simEls.input.value = promptText;
      simEls.input.focus();
    });
  });

  simEls.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = simEls.input.value.trim();
    if (!text) return;
    state.simHistory.push({ role: 'user', text });
    simEls.input.value = '';
    renderSimulator();

    simEls.sendBtn.disabled = true;
    try {
      const res = await apiJson('/api/ai/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: state.simHistory }),
      });
      state.simHistory.push({ role: 'assistant', text: res.replyText });
      renderSimulator();
      const viaLabel = res.providerName || res.provider
        ? ` | Via: ${res.providerName || res.provider} (${res.model || ''})${res.failoverUsed ? ' [failover]' : ''}`
        : '';
      simEls.debugMeta.textContent = `Detected Stage: ${res.meta?.stage} | Needs Human: ${
        res.meta?.needsHuman ? `YES (${res.meta.reason || 'review'})` : 'No'
      }${res.meta?.brochureCourseId ? ` | Would attach brochure: ${res.meta.brochureCourseId}` : ''}${viaLabel}`;
    } catch (err) {
      state.simHistory.pop();
      renderSimulator();
      showToast(err.message, 'error');
    } finally {
      simEls.sendBtn.disabled = false;
    }
  });

  // --- AI APIs & Failover Tab ---
  const PROVIDER_PRESETS = {
    gemini: {
      name: 'Google Gemini (Free)',
      type: 'gemini',
      preset: 'gemini',
      model: 'gemini-2.5-flash',
      baseUrl: '',
    },
    groq: {
      name: 'Groq (Free)',
      type: 'openai_compatible',
      preset: 'groq',
      model: 'llama-3.3-70b-versatile',
      baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
    },
    openrouter: {
      name: 'OpenRouter (:free)',
      type: 'openai_compatible',
      preset: 'openrouter',
      model: 'meta-llama/llama-3.3-70b-instruct:free',
      baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
    },
    cerebras: {
      name: 'Cerebras (Free)',
      type: 'openai_compatible',
      preset: 'cerebras',
      model: 'llama3.1-8b',
      baseUrl: 'https://api.cerebras.ai/v1/chat/completions',
    },
    mistral: {
      name: 'Mistral (Free)',
      type: 'openai_compatible',
      preset: 'mistral',
      model: 'mistral-small-latest',
      baseUrl: 'https://api.mistral.ai/v1/chat/completions',
    },
    github: {
      name: 'GitHub Models (Free)',
      type: 'openai_compatible',
      preset: 'github',
      model: 'gpt-4o-mini',
      baseUrl: 'https://models.inference.ai.azure.com/chat/completions',
    },
    ollama: {
      name: 'Ollama (Local)',
      type: 'openai_compatible',
      preset: 'ollama',
      model: 'llama3.2',
      baseUrl: 'http://localhost:11434/v1/chat/completions',
    },
    custom: {
      name: 'Custom OpenAI-Compatible',
      type: 'openai_compatible',
      preset: 'custom',
      model: '',
      baseUrl: '',
    },
  };

  const apiEls = {
    form: $('aiApisForm'),
    timeoutSec: $('providerTimeoutSecInput'),
    cooldownSec: $('cooldownSecInput'),
    list: $('providersList'),
    saveBtn: $('saveApisConfigBtn'),
    badge: $('activeProvidersBadge'),
  };

  function makeLocalProviderId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return `prov-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  }

  function cloneProvidersForDraft(list) {
    return (Array.isArray(list) ? list : []).map((p) => ({
      ...p,
      pendingApiKey: '',
      clearApiKey: false,
    }));
  }

  function syncDraftProvidersFromDom() {
    if (!apiEls.list) return;
    const cards = apiEls.list.querySelectorAll('.ai-provider-card[data-id]');
    if (!cards.length) return;
    const byId = new Map(state.draftProviders.map((p) => [p.id, p]));
    const updated = [];
    cards.forEach((card) => {
      const id = card.dataset.id;
      const existing = byId.get(id);
      if (!existing) return;
      const nameEl = card.querySelector('[data-field="name"]');
      const typeEl = card.querySelector('[data-field="type"]');
      const modelEl = card.querySelector('[data-field="model"]');
      const baseUrlEl = card.querySelector('[data-field="baseUrl"]');
      const apiKeyEl = card.querySelector('[data-field="apiKey"]');
      const enabledEl = card.querySelector('[data-field="enabled"]');

      updated.push({
        ...existing,
        name: nameEl ? nameEl.value.trim() : existing.name,
        type: typeEl ? typeEl.value : existing.type,
        model: modelEl ? modelEl.value.trim() : existing.model,
        baseUrl: baseUrlEl ? baseUrlEl.value.trim() : existing.baseUrl,
        pendingApiKey: apiKeyEl ? apiKeyEl.value.trim() : existing.pendingApiKey || '',
        enabled: enabledEl ? enabledEl.checked : existing.enabled !== false,
      });
    });
    state.draftProviders = updated;
  }

  function getProviderStatusPill(p) {
    if (p.enabled === false) {
      return '<span class="tag-pill apis-status-pill is-muted">Disabled</span>';
    }
    const isLocal = p.type === 'openai_compatible' && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(p.baseUrl || '');
    const hasKey = (!p.clearApiKey && p.hasApiKey) || Boolean(p.pendingApiKey) || isLocal;
    if (!hasKey) {
      return '<span class="tag-pill apis-status-pill is-warning">Needs API key</span>';
    }
    const runtime = state.providerStatuses?.[p.id];
    if (runtime?.status === 'cooldown' && runtime.cooldownRemainingSec > 0) {
      return `<span class="tag-pill apis-status-pill is-warning">Cooldown (${runtime.cooldownRemainingSec}s)</span>`;
    }
    if (runtime?.lastError && runtime.status === 'error') {
      return '<span class="tag-pill apis-status-pill is-error">Last call failed</span>';
    }
    if (runtime?.lastSuccessAt) {
      return `<span class="tag-pill apis-status-pill is-healthy">Healthy${runtime.lastLatencyMs ? ` · ${runtime.lastLatencyMs}ms` : ''}</span>`;
    }
    return '<span class="tag-pill apis-status-pill is-ready">Ready</span>';
  }

  function formatEndpointHost(baseUrl) {
    const raw = String(baseUrl || '').trim();
    if (!raw) return '';
    try {
      return new URL(raw).host;
    } catch {
      return raw;
    }
  }

  function protocolLabel(type) {
    if (type === 'gemini') return 'Google Gemini';
    if (type === 'openai') return 'OpenAI';
    return 'OpenAI-Compatible';
  }

  function renderProvidersList() {
    const enabledReadyCount = (state.config?.providers || []).filter((p) => p.enabled !== false && p.hasApiKey).length;
    if (apiEls.badge) {
      apiEls.badge.textContent = `${enabledReadyCount}`;
    }

    const totalEl = $('apisKpiTotal');
    const readyEl = $('apisKpiReady');
    const issuesEl = $('apisKpiIssues');
    if (totalEl) totalEl.textContent = String(state.draftProviders.length);
    if (readyEl) {
      const draftReady = state.draftProviders.filter((p) => {
        if (p.enabled === false) return false;
        const isLocal = p.type === 'openai_compatible' && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(p.baseUrl || '');
        return (!p.clearApiKey && p.hasApiKey) || Boolean(p.pendingApiKey) || isLocal;
      }).length;
      readyEl.textContent = String(draftReady);
    }
    if (issuesEl) {
      const issueCount = state.draftProviders.filter((p) => {
        if (p.enabled === false) return false;
        const rt = state.providerStatuses?.[p.id];
        return (rt?.status === 'cooldown' && rt.cooldownRemainingSec > 0) || rt?.status === 'error';
      }).length;
      issuesEl.textContent = String(issueCount);
    }

    if (!state.draftProviders.length) {
      apiEls.list.innerHTML =
        '<div class="library-empty">No AI API providers configured yet. Click one of the free presets above (such as Google Gemini, Groq, or OpenRouter) to add your first provider and backups.</div>';
      return;
    }

    apiEls.list.innerHTML = state.draftProviders
      .map((p, idx) => {
        const isEditing = state.editingProviderIds.has(p.id);
        const priorityText = idx === 0 ? '#1 Primary' : `#${idx + 1} Fallback`;
        const showBaseUrl = p.type === 'openai_compatible';
        const hasSavedKey = !p.clearApiKey && p.hasApiKey;
        const keyPlaceholder = p.isLocal
          ? 'Optional for local endpoint'
          : hasSavedKey
          ? `Saved (${p.apiKeyMasked}) — leave blank to keep`
          : 'Paste API key';
        const testNote = state.providerTestResults[p.id];
        const runtime = state.providerStatuses?.[p.id];

        const keySummary = p.pendingApiKey
          ? 'Key entered (unsaved)'
          : p.isLocal
          ? 'Local endpoint'
          : hasSavedKey
          ? p.apiKeyMasked || 'Saved'
          : 'No key';
        const hostSummary = showBaseUrl && p.baseUrl ? formatEndpointHost(p.baseUrl) : '';

        const editorHtml = isEditing
          ? `
            <div class="ai-provider-editor">
              <div class="ai-provider-grid">
                <div class="field">
                  <label>Provider Label</label>
                  <input type="text" data-field="name" value="${escapeHtml(p.name || '')}" placeholder="e.g. Groq Free Backup" />
                </div>
                <div class="field">
                  <label>API Protocol</label>
                  <select data-field="type">
                    <option value="gemini" ${p.type === 'gemini' ? 'selected' : ''}>Google Gemini API</option>
                    <option value="openai_compatible" ${p.type === 'openai_compatible' ? 'selected' : ''}>OpenAI-Compatible (Groq, OpenRouter, Mistral, Ollama...)</option>
                    <option value="openai" ${p.type === 'openai' ? 'selected' : ''}>OpenAI Official API</option>
                  </select>
                </div>
                <div class="field">
                  <label>Model Name</label>
                  <input type="text" data-field="model" value="${escapeHtml(p.model || '')}" placeholder="e.g. gemini-2.5-flash or llama-3.3-70b-versatile" />
                </div>
                <div class="field">
                  <label>API Key <span class="subtle">${hasSavedKey ? `(${escapeHtml(p.apiKeySource || 'saved')})` : ''}</span></label>
                  <div class="ai-provider-key-row">
                    <input type="password" data-field="apiKey" value="${escapeHtml(p.pendingApiKey || '')}" placeholder="${escapeHtml(keyPlaceholder)}" autocomplete="off" />
                    ${hasSavedKey && !p.isLocal ? `<button class="btn btn-secondary btn-xs" type="button" data-action="clear-key" data-id="${escapeHtml(p.id)}">Clear</button>` : ''}
                  </div>
                </div>
                <div class="field ai-field-full" ${showBaseUrl ? '' : 'hidden'}>
                  <label>Chat Completions URL</label>
                  <input type="url" data-field="baseUrl" value="${escapeHtml(p.baseUrl || '')}" placeholder="https://api.groq.com/openai/v1/chat/completions" />
                </div>
              </div>
              <div class="ai-provider-editor-foot">
                <button class="btn btn-secondary btn-xs" type="button" data-action="toggle-edit" data-id="${escapeHtml(p.id)}">Done editing</button>
              </div>
            </div>
          `
          : `
            <div class="ai-provider-summary" data-action="toggle-edit" data-id="${escapeHtml(p.id)}" role="button" tabindex="0" title="Click to edit provider">
              <span class="ai-provider-chip"><strong>Model:</strong> ${escapeHtml(p.model || 'Not set')}</span>
              <span class="ai-provider-chip"><strong>Protocol:</strong> ${escapeHtml(protocolLabel(p.type))}</span>
              ${hostSummary ? `<span class="ai-provider-chip"><strong>Host:</strong> ${escapeHtml(hostSummary)}</span>` : ''}
              <span class="ai-provider-chip"><strong>Key:</strong> ${escapeHtml(keySummary)}</span>
              <span class="ai-provider-edit-hint">Click to edit</span>
            </div>
          `;

        return `
          <div class="ai-provider-card${idx === 0 ? ' is-primary' : ''}${p.enabled === false ? ' is-disabled' : ''}${isEditing ? ' is-editing' : ''}" data-id="${escapeHtml(p.id)}">
            <div class="ai-provider-head">
              <div class="ai-provider-title">
                <span class="ai-provider-priority">${priorityText}</span>
                <strong>${escapeHtml(p.name || 'AI Provider')}</strong>
                ${getProviderStatusPill(p)}
              </div>
              <div class="ai-provider-controls">
                <label class="ai-checkbox-row" style="margin-right:6px;">
                  <input type="checkbox" data-field="enabled" ${p.enabled !== false ? 'checked' : ''} />
                  <span>Enabled</span>
                </label>
                <button class="btn btn-secondary btn-xs" type="button" data-action="move-up" data-id="${escapeHtml(p.id)}" ${idx === 0 ? 'disabled' : ''}>Up</button>
                <button class="btn btn-secondary btn-xs" type="button" data-action="move-down" data-id="${escapeHtml(p.id)}" ${idx === state.draftProviders.length - 1 ? 'disabled' : ''}>Down</button>
                <button class="btn btn-secondary btn-xs" type="button" data-action="test" data-id="${escapeHtml(p.id)}">Test</button>
                <button class="btn btn-secondary btn-xs" type="button" data-action="toggle-edit" data-id="${escapeHtml(p.id)}">${isEditing ? 'Collapse' : 'Edit'}</button>
                <button class="icon-btn danger-icon" type="button" data-action="remove" data-id="${escapeHtml(p.id)}" title="Remove provider"><svg><use href="#i-trash"/></svg></button>
              </div>
            </div>
            ${editorHtml}
            ${testNote ? `<div class="ai-provider-test-note ${testNote.ok ? 'is-ok' : 'is-error'}">${escapeHtml(testNote.message)}</div>` : ''}
            ${!testNote && runtime?.lastError ? `<div class="ai-provider-test-note is-error">Last runtime error: ${escapeHtml(runtime.lastError)}</div>` : ''}
          </div>
        `;
      })
      .join('');
  }

  document.querySelectorAll('.ai-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = PROVIDER_PRESETS[btn.dataset.preset];
      if (!preset) return;
      syncDraftProvidersFromDom();
      const sameCount = state.draftProviders.filter((p) => p.preset === preset.preset).length;
      const newId = makeLocalProviderId();
      state.draftProviders.push({
        id: newId,
        name: sameCount > 0 ? `${preset.name} #${sameCount + 1}` : preset.name,
        type: preset.type,
        preset: preset.preset,
        model: preset.model,
        baseUrl: preset.baseUrl,
        enabled: true,
        hasApiKey: false,
        apiKeySource: 'none',
        apiKeyMasked: '',
        isLocal: preset.preset === 'ollama',
        pendingApiKey: '',
        clearApiKey: false,
      });
      state.editingProviderIds.add(newId);
      renderProvidersList();
    });
  });

  apiEls.list.addEventListener('change', (e) => {
    const field = e.target?.dataset?.field;
    if (field === 'type') {
      syncDraftProvidersFromDom();
      const card = e.target.closest('.ai-provider-card');
      const id = card?.dataset?.id;
      const item = state.draftProviders.find((p) => p.id === id);
      if (item && !item.model) {
        item.model = item.type === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini';
      }
      renderProvidersList();
    } else if (field === 'enabled') {
      syncDraftProvidersFromDom();
      renderProvidersList();
    }
  });

  apiEls.list.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('[data-action="toggle-edit"]')) {
      e.preventDefault();
      e.target.closest('[data-action="toggle-edit"]').click();
    }
  });

  apiEls.list.addEventListener('click', async (e) => {
    const trigger = e.target.closest('[data-action]');
    if (!trigger) return;
    const action = trigger.dataset.action;
    const id = trigger.dataset.id;
    syncDraftProvidersFromDom();
    const idx = state.draftProviders.findIndex((p) => p.id === id);
    if (idx === -1) return;

    if (action === 'toggle-edit') {
      if (state.editingProviderIds.has(id)) {
        state.editingProviderIds.delete(id);
      } else {
        state.editingProviderIds.add(id);
      }
      renderProvidersList();
    } else if (action === 'move-up' && idx > 0) {
      const [item] = state.draftProviders.splice(idx, 1);
      state.draftProviders.splice(idx - 1, 0, item);
      renderProvidersList();
    } else if (action === 'move-down' && idx < state.draftProviders.length - 1) {
      const [item] = state.draftProviders.splice(idx, 1);
      state.draftProviders.splice(idx + 1, 0, item);
      renderProvidersList();
    } else if (action === 'clear-key') {
      state.draftProviders[idx].clearApiKey = true;
      state.draftProviders[idx].pendingApiKey = '';
      state.draftProviders[idx].hasApiKey = false;
      state.draftProviders[idx].apiKeyMasked = '';
      renderProvidersList();
    } else if (action === 'remove') {
      state.draftProviders.splice(idx, 1);
      state.editingProviderIds.delete(id);
      delete state.providerTestResults[id];
      renderProvidersList();
    } else if (action === 'test') {
      const item = state.draftProviders[idx];
      trigger.disabled = true;
      trigger.textContent = 'Testing...';
      try {
        const res = await apiJson('/api/ai/providers/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: item.id,
            name: item.name,
            type: item.type,
            model: item.model,
            baseUrl: item.baseUrl,
            apiKey: item.pendingApiKey || undefined,
          }),
        });
        state.providerStatuses = res.providerStatuses || state.providerStatuses;
        state.providerTestResults[id] = {
          ok: true,
          message: `Connected (${res.latencyMs}ms) · Model replied: "${res.sampleReply}"`,
        };
        showToast(`${item.name} is working (${res.latencyMs}ms).`);
      } catch (err) {
        state.providerTestResults[id] = {
          ok: false,
          message: `Test failed: ${err.message}`,
        };
        showToast(`${item.name}: ${err.message}`, 'error');
      } finally {
        renderProvidersList();
      }
    }
  });

  apiEls.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    syncDraftProvidersFromDom();
    apiEls.saveBtn.disabled = true;
    try {
      const payloadProviders = state.draftProviders.map((p) => {
        const out = {
          id: p.id,
          name: p.name,
          type: p.type,
          preset: p.preset,
          model: p.model,
          baseUrl: p.baseUrl,
          enabled: p.enabled !== false,
        };
        if (p.clearApiKey) out.clearApiKey = true;
        else if (p.pendingApiKey) out.apiKey = p.pendingApiKey;
        return out;
      });

      const res = await apiJson('/api/ai/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          providers: payloadProviders,
          providerTimeoutSec: Number(apiEls.timeoutSec.value) || 15,
          cooldownSec: Number(apiEls.cooldownSec.value) ?? 120,
        }),
      });
      state.config = res.config;
      state.providerStatuses = res.providerStatuses || {};
      state.draftProviders = cloneProvidersForDraft(res.config.providers || []);
      state.editingProviderIds.clear();
      renderConfigForm();
      showToast('API providers and failover order saved.');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      apiEls.saveBtn.disabled = false;
    }
  });

  // --- Prompt & Behavior Tab ---
  const cfgEls = {
    form: $('aiConfigForm'),
    campusName: $('campusNameInput'),
    campusInfo: $('campusInfoInput'),
    debounceSec: $('debounceSecInput'),
    humanPauseHours: $('humanPauseHoursInput'),
    whitelistOnly: $('whitelistOnlyCheck'),
    whitelistNumbers: $('whitelistNumbersInput'),
    ignoreGroups: $('ignoreGroupsCheck'),
    sendTyping: $('sendTypingCheck'),
    saveBtn: $('saveAiConfigBtn'),
    promptInput: $('masterPromptInput'),
    savePromptBtn: $('savePromptBtn'),
  };

  function renderConfigForm() {
    const c = state.config;
    if (!c) return;
    renderMasterSwitch();
    apiEls.timeoutSec.value = c.providerTimeoutSec ?? 15;
    apiEls.cooldownSec.value = c.cooldownSec ?? 120;
    renderProvidersList();

    cfgEls.campusName.value = c.campusName || '';
    cfgEls.campusInfo.value = c.campusInfo || '';
    cfgEls.debounceSec.value = c.debounceSec ?? 4;
    cfgEls.humanPauseHours.value = c.humanPauseHours ?? 12;
    cfgEls.whitelistOnly.checked = Boolean(c.whitelistOnly);
    cfgEls.whitelistNumbers.value = c.whitelistNumbers || '';
    cfgEls.ignoreGroups.checked = c.ignoreGroups !== false;
    cfgEls.sendTyping.checked = c.sendTyping !== false;
  }

  async function loadConfigAndPrompt() {
    const [cfgRes, promptRes] = await Promise.all([
      apiJson('/api/ai/config'),
      apiJson('/api/ai/prompt'),
    ]);
    state.config = cfgRes.config;
    state.providerStatuses = cfgRes.providerStatuses || {};
    state.draftProviders = cloneProvidersForDraft(cfgRes.config?.providers || []);
    renderConfigForm();
    cfgEls.promptInput.value = promptRes.content || '';
  }

  cfgEls.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    cfgEls.saveBtn.disabled = true;
    try {
      const payload = {
        campusName: cfgEls.campusName.value.trim(),
        campusInfo: cfgEls.campusInfo.value,
        debounceSec: Number(cfgEls.debounceSec.value) || 4,
        humanPauseHours: Number(cfgEls.humanPauseHours.value) ?? 12,
        whitelistOnly: cfgEls.whitelistOnly.checked,
        whitelistNumbers: cfgEls.whitelistNumbers.value,
        ignoreGroups: cfgEls.ignoreGroups.checked,
        sendTyping: cfgEls.sendTyping.checked,
      };
      const res = await apiJson('/api/ai/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      state.config = res.config;
      state.providerStatuses = res.providerStatuses || state.providerStatuses;
      renderConfigForm();
      showToast('Campus profile & behavior settings saved.');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      cfgEls.saveBtn.disabled = false;
    }
  });

  cfgEls.savePromptBtn.addEventListener('click', async () => {
    cfgEls.savePromptBtn.disabled = true;
    try {
      await apiJson('/api/ai/prompt', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: cfgEls.promptInput.value }),
      });
      showToast('Master prompt (prompt/prompt.md) saved.');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      cfgEls.savePromptBtn.disabled = false;
    }
  });

  (async function init() {
    await initShared({
      onAiConversation: (payload) => {
        if (payload?.conversation) upsertLocalConvo(payload.conversation);
      },
      onAiConfig: (payload) => {
        if (payload?.config) {
          state.config = payload.config;
          state.providerStatuses = payload.providerStatuses || state.providerStatuses;
          state.draftProviders = cloneProvidersForDraft(payload.config.providers || []);
          renderConfigForm();
        }
      },
    });

    try {
      await Promise.all([loadConfigAndPrompt(), loadCourses(), loadConversations()]);
      const params = new URLSearchParams(window.location.search);
      const chatParam = params.get('chat');
      const tabParam = params.get('tab');
      if (chatParam) {
        state.selectedChatId = chatParam;
        if (inboxEls.shell) inboxEls.shell.dataset.mobileView = 'thread';
        renderInboxList();
        renderSelectedThread();
        switchTab(tabParam || 'inbox');
      } else if (tabParam) {
        switchTab(tabParam);
      }
    } catch (err) {
      showToast(`Could not load AI Ambassador data: ${err.message}`, 'error');
    }
  })();
})();
