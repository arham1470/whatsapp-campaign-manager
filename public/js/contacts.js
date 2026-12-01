(() => {
  const {
    $,
    escapeHtml,
    number,
    formatBytes,
    formatTime,
    apiJson,
    showToast,
    askConfirmation,
    initShared,
  } = window.WAManager;

  const els = {
    contactListFormTitle: $('contactListFormTitle'),
    contactListForm: $('contactListForm'),
    contactListNameInput: $('contactListNameInput'),
    contactListCountryCode: $('contactListCountryCode'),
    contactListDropzone: $('contactListDropzone'),
    contactListFile: $('contactListFile'),
    contactListFileName: $('contactListFileName'),
    contactListNumbersText: $('contactListNumbersText'),
    contactListEditHint: $('contactListEditHint'),
    cancelContactListEditBtn: $('cancelContactListEditBtn'),
    saveContactListFormBtn: $('saveContactListFormBtn'),
    contactListSearchInput: $('contactListSearchInput'),
    contactListCountBadge: $('contactListCountBadge'),
    contactListsContainer: $('contactListsContainer'),
  };

  let contactLists = [];
  let editingId = null;

  function setFileLabel(file) {
    els.contactListFileName.textContent = file
      ? `${file.name} · ${formatBytes(file.size)}`
      : 'Optional if pasting numbers below';
  }

  function resetForm() {
    editingId = null;
    els.contactListFormTitle.textContent = 'Create contact list';
    els.saveContactListFormBtn.textContent = 'Save list';
    els.cancelContactListEditBtn.hidden = true;
    els.contactListEditHint.hidden = true;
    els.contactListForm.reset();
    setFileLabel(null);
  }

  function contactsToEditableCsv(list) {
    const contacts = list.contacts || [];
    const extraFields = new Set(['name']);
    contacts.forEach((c) => Object.keys(c.variables || {}).forEach((k) => extraFields.add(k)));
    const headers = ['phone', ...Array.from(extraFields)];
    const escapeCsv = (val) => {
      const str = String(val ?? '');
      return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
    };
    const rows = [headers];
    contacts.forEach((c) => {
      rows.push(
        headers.map((h) => (h === 'phone' ? c.phone : h === 'name' ? c.name || c.variables?.name || '' : c.variables?.[h] ?? ''))
      );
    });
    return rows.map((row) => row.map(escapeCsv).join(',')).join('\n');
  }

  async function startEdit(id) {
    try {
      const data = await apiJson(`/api/contact-lists/${id}`);
      const list = data.contactList;
      editingId = list.id;
      els.contactListFormTitle.textContent = 'Edit contact list';
      els.saveContactListFormBtn.textContent = 'Update list';
      els.cancelContactListEditBtn.hidden = false;
      els.contactListEditHint.hidden = false;
      els.contactListNameInput.value = list.name;
      els.contactListCountryCode.value = list.defaultCountryCode || '';
      els.contactListNumbersText.value = contactsToEditableCsv(list);
      els.contactListFile.value = '';
      setFileLabel(null);
      els.contactListNameInput.focus();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderContactLists() {
    const query = els.contactListSearchInput.value.trim().toLowerCase();
    const filtered = contactLists.filter(
      (list) =>
        !query ||
        list.name.toLowerCase().includes(query) ||
        (list.fields || []).some((f) => f.toLowerCase().includes(query))
    );

    els.contactListCountBadge.textContent = `${contactLists.length} list${contactLists.length === 1 ? '' : 's'}`;

    if (!filtered.length) {
      els.contactListsContainer.innerHTML = contactLists.length
        ? '<div class="library-empty">No saved contact lists match your search.</div>'
        : '<div class="library-empty">No saved contact lists yet. Import or paste contacts on the left.</div>';
      return;
    }

    els.contactListsContainer.innerHTML = filtered
      .map((list) => {
        const sampleRows = (list.sample || [])
          .map((c) => `+${escapeHtml(c.phone)}${c.name ? ` · ${escapeHtml(c.name)}` : ''}`)
          .join('\n');
        const fieldsHtml = (list.fields || []).length
          ? `<div class="library-tags">${list.fields
              .map((f) => `<span class="tag-pill">{{${escapeHtml(f)}}}</span>`)
              .join('')}</div>`
          : '';
        return `
          <article class="library-item" data-id="${escapeHtml(list.id)}">
            <div class="library-item-head">
              <div>
                <h4>${escapeHtml(list.name)}</h4>
                <span class="subtle">${number(list.count)} contact${list.count === 1 ? '' : 's'} · Updated ${formatTime(list.updatedAt || list.createdAt)}</span>
              </div>
              <div class="library-item-actions">
                <a class="btn btn-primary btn-sm" href="/create?list=${encodeURIComponent(list.id)}">Use in campaign</a>
                <a class="icon-btn" href="/api/contact-lists/${encodeURIComponent(list.id)}/export" title="Export CSV" aria-label="Export CSV">
                  <svg><use href="#i-download"/></svg>
                </a>
                <button class="btn btn-secondary btn-sm" type="button" data-action="edit" data-id="${escapeHtml(list.id)}">Edit</button>
                <button class="icon-btn danger-icon" type="button" data-action="delete" data-id="${escapeHtml(list.id)}" title="Delete list" aria-label="Delete list">
                  <svg><use href="#i-trash"/></svg>
                </button>
              </div>
            </div>
            ${sampleRows ? `<p class="library-item-preview mono">${sampleRows}${list.count > 5 ? `\n… and ${number(list.count - 5)} more` : ''}</p>` : ''}
            ${fieldsHtml}
          </article>
        `;
      })
      .join('');
  }

  async function loadContactLists() {
    const data = await apiJson('/api/contact-lists');
    contactLists = data.contactLists || [];
    renderContactLists();
  }

  els.contactListFile.addEventListener('change', () => setFileLabel(els.contactListFile.files[0]));
  ['dragenter', 'dragover'].forEach((ev) =>
    els.contactListDropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      els.contactListDropzone.classList.add('is-dragging');
    })
  );
  ['dragleave', 'drop'].forEach((ev) =>
    els.contactListDropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      els.contactListDropzone.classList.remove('is-dragging');
    })
  );
  els.contactListDropzone.addEventListener('drop', (e) => {
    const file = e.dataTransfer.files[0];
    if (!file) return;
    const transfer = new DataTransfer();
    transfer.items.add(file);
    els.contactListFile.files = transfer.files;
    setFileLabel(file);
  });

  els.contactListSearchInput.addEventListener('input', renderContactLists);
  els.cancelContactListEditBtn.addEventListener('click', resetForm);

  els.contactListForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = els.contactListNameInput.value.trim();
    if (!name) {
      showToast('Enter a name for the contact list.', 'error');
      els.contactListNameInput.focus();
      return;
    }

    const formData = new FormData();
    formData.append('name', name);
    formData.append('defaultCountryCode', els.contactListCountryCode.value.trim());
    formData.append('numbersText', els.contactListNumbersText.value);
    if (els.contactListFile.files[0]) {
      formData.append('contactsFile', els.contactListFile.files[0]);
    }

    els.saveContactListFormBtn.disabled = true;
    try {
      if (editingId) {
        const res = await apiJson(`/api/contact-lists/${editingId}`, { method: 'PUT', body: formData });
        showToast(`Updated “${res.contactList.name}” (${res.importSummary.valid} valid).`);
      } else {
        const res = await apiJson('/api/contact-lists', { method: 'POST', body: formData });
        showToast(`Saved “${res.contactList.name}” with ${res.importSummary.valid} contact${res.importSummary.valid === 1 ? '' : 's'}.`);
      }
      resetForm();
      await loadContactLists();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      els.saveContactListFormBtn.disabled = false;
    }
  });

  els.contactListsContainer.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    const action = btn.dataset.action;
    const list = contactLists.find((item) => item.id === id);
    if (!list) return;

    if (action === 'edit') {
      startEdit(id);
    } else if (action === 'delete') {
      askConfirmation({
        title: 'Delete saved contact list?',
        message: `“${list.name}” (${number(list.count)} contacts) will be removed. Existing campaigns are not affected.`,
        confirmLabel: 'Delete list',
        onConfirm: async () => {
          try {
            await apiJson(`/api/contact-lists/${id}`, { method: 'DELETE' });
            if (editingId === id) resetForm();
            await loadContactLists();
            showToast('Contact list deleted.');
          } catch (err) {
            showToast(err.message, 'error');
          }
        },
      });
    }
  });

  (async function init() {
    await initShared();
    try {
      await loadContactLists();
    } catch (err) {
      showToast(`Could not load contact lists: ${err.message}`, 'error');
    }
  })();
})();
