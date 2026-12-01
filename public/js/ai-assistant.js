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
      showToast('Add and save your AI API key in "AI API & Prompt Settings" first.', 'error');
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
    const openCount = state.courses.filter((c) => c.status === 'open' || c.status === 'upcoming').length;
    courseEls.openBadge.textContent = `${openCount} active`;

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
          ? `<a class="tag-pill" href="${escapeHtml(c.brochure.url)}" target="_blank" rel="noopener">Brochure attached</a>`
          : '';
        const nextStatus = c.status === 'closed' ? 'open' : 'closed';
        const toggleLabel = c.status === 'closed' ? 'Mark Open' : 'Mark Closed';
        return `
          <article class="library-item">
            <div class="library-item-head">
              <div>
                <h4>${escapeHtml(c.title)} ${badge(c.status)}</h4>
                <span class="subtle">Updated ${formatTime(c.updatedAt || c.createdAt)}</span>
              </div>
              <div class="library-item-actions">
                <button class="btn btn-secondary btn-sm" type="button" data-action="toggle-status" data-next="${nextStatus}" data-id="${escapeHtml(c.id)}">${toggleLabel}</button>
                <button class="btn btn-secondary btn-sm" type="button" data-action="edit" data-id="${escapeHtml(c.id)}">Edit</button>
                <button class="icon-btn danger-icon" type="button" data-action="delete" data-id="${escapeHtml(c.id)}" title="Delete course"><svg><use href="#i-trash"/></svg></button>
              </div>
            </div>
            <p class="library-item-preview">${escapeHtml(c.details)}</p>
            ${brochureHtml ? `<div class="library-tags">${brochureHtml}</div>` : ''}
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
          ? '<span class="tag-pill" style="margin-left:4px;">Campaign</span>'
          : '';
        const resolveBtn = c.needsHuman
          ? `<button class="btn btn-primary btn-sm" type="button" data-summary-action="resolve" data-chat-id="${escapeHtml(c.chatId)}">Mark handled</button>`
          : '';
        const pauseBtnLabel = paused ? 'Resume' : 'Pause';

        return `
          <tr>
            <td>
              <div><strong>${escapeHtml(c.name || c.phone || c.chatId)}</strong>${campaignTag}</div>
              <div class="subtle" style="font-size:0.78rem;">+${escapeHtml(c.phone || '')}</div>
            </td>
            <td>${escapeHtml(c.interestedCourse || 'General')}</td>
            <td style="max-width:320px;">
              <div style="font-size:0.84rem;color:var(--text-2);line-height:1.4;">${escapeHtml(summaryText)}</div>
              <div class="subtle" style="font-size:0.73rem;margin-top:2px;">${msgCount} message${msgCount === 1 ? '' : 's'}</div>
            </td>
            <td>
              <div>${escapeHtml(botReplyText)}</div>
              <div class="subtle" style="font-size:0.73rem;">Active ${formatTime(c.lastMessageAt)}</div>
            </td>
            <td>${getConditionBadge(c)}</td>
            <td class="actions-col">
              <div class="library-item-actions" style="justify-content:flex-end;">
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
      simEls.debugMeta.textContent = `Detected Stage: ${res.meta?.stage} | Needs Human: ${
        res.meta?.needsHuman ? `YES (${res.meta.reason || 'review'})` : 'No'
      }${res.meta?.brochureCourseId ? ` | Would attach brochure: ${res.meta.brochureCourseId}` : ''}`;
    } catch (err) {
      state.simHistory.pop();
      renderSimulator();
      showToast(err.message, 'error');
    } finally {
      simEls.sendBtn.disabled = false;
    }
  });

  // --- Settings & Master Prompt Tab ---
  const cfgEls = {
    form: $('aiConfigForm'),
    provider: $('aiProviderSelect'),
    model: $('aiModelInput'),
    apiKey: $('aiApiKeyInput'),
    apiKeyStatus: $('apiKeyStatusBadge'),
    baseUrlField: $('aiBaseUrlField'),
    baseUrl: $('aiBaseUrlInput'),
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

  function syncProviderUi() {
    cfgEls.baseUrlField.hidden = cfgEls.provider.value !== 'openai_compatible';
  }

  cfgEls.provider.addEventListener('change', () => {
    syncProviderUi();
    if (cfgEls.provider.value === 'gemini' && cfgEls.model.value.startsWith('gpt-')) {
      cfgEls.model.value = 'gemini-2.5-flash';
    } else if (cfgEls.provider.value === 'openai' && cfgEls.model.value.startsWith('gemini')) {
      cfgEls.model.value = 'gpt-4o-mini';
    }
  });

  function renderConfigForm() {
    const c = state.config;
    if (!c) return;
    renderMasterSwitch();
    cfgEls.provider.value = c.provider || 'gemini';
    cfgEls.model.value = c.model || 'gemini-2.5-flash';
    cfgEls.baseUrl.value = c.baseUrl || '';
    cfgEls.campusName.value = c.campusName || '';
    cfgEls.campusInfo.value = c.campusInfo || '';
    cfgEls.debounceSec.value = c.debounceSec ?? 4;
    cfgEls.humanPauseHours.value = c.humanPauseHours ?? 12;
    cfgEls.whitelistOnly.checked = Boolean(c.whitelistOnly);
    cfgEls.whitelistNumbers.value = c.whitelistNumbers || '';
    cfgEls.ignoreGroups.checked = c.ignoreGroups !== false;
    cfgEls.sendTyping.checked = c.sendTyping !== false;
    cfgEls.apiKey.value = '';
    cfgEls.apiKeyStatus.textContent = c.hasApiKey
      ? `(Configured via ${c.apiKeySource}: ${c.apiKeyMasked})`
      : '(Not configured)';
    syncProviderUi();
  }

  async function loadConfigAndPrompt() {
    const [cfgRes, promptRes] = await Promise.all([
      apiJson('/api/ai/config'),
      apiJson('/api/ai/prompt'),
    ]);
    state.config = cfgRes.config;
    renderConfigForm();
    cfgEls.promptInput.value = promptRes.content || '';
  }

  cfgEls.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    cfgEls.saveBtn.disabled = true;
    try {
      const payload = {
        provider: cfgEls.provider.value,
        model: cfgEls.model.value.trim(),
        baseUrl: cfgEls.baseUrl.value.trim(),
        campusName: cfgEls.campusName.value.trim(),
        campusInfo: cfgEls.campusInfo.value,
        debounceSec: Number(cfgEls.debounceSec.value) || 4,
        humanPauseHours: Number(cfgEls.humanPauseHours.value) ?? 12,
        whitelistOnly: cfgEls.whitelistOnly.checked,
        whitelistNumbers: cfgEls.whitelistNumbers.value,
        ignoreGroups: cfgEls.ignoreGroups.checked,
        sendTyping: cfgEls.sendTyping.checked,
      };
      if (cfgEls.apiKey.value.trim()) {
        payload.apiKey = cfgEls.apiKey.value.trim();
      }
      const res = await apiJson('/api/ai/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      state.config = res.config;
      renderConfigForm();
      showToast('AI settings saved.');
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
