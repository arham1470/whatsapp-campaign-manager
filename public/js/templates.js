(() => {
  const {
    $,
    escapeHtml,
    formatTime,
    apiJson,
    showToast,
    askConfirmation,
    initShared,
  } = window.WAManager;

  const els = {
    templateFormTitle: $('templateFormTitle'),
    templateForm: $('templateForm'),
    templateNameInput: $('templateNameInput'),
    templateContentInput: $('templateContentInput'),
    templateCharCount: $('templateCharCount'),
    cancelTemplateEditBtn: $('cancelTemplateEditBtn'),
    saveTemplateFormBtn: $('saveTemplateFormBtn'),
    templateSearchInput: $('templateSearchInput'),
    templateCountBadge: $('templateCountBadge'),
    templatesList: $('templatesList'),
  };

  let templates = [];
  let editingId = null;

  function updateCharCount() {
    const len = els.templateContentInput.value.length;
    els.templateCharCount.textContent = `${len} character${len === 1 ? '' : 's'}`;
  }

  function resetForm() {
    editingId = null;
    els.templateFormTitle.textContent = 'Create template';
    els.saveTemplateFormBtn.textContent = 'Save template';
    els.cancelTemplateEditBtn.hidden = true;
    els.templateForm.reset();
    updateCharCount();
  }

  function startEdit(template) {
    editingId = template.id;
    els.templateFormTitle.textContent = 'Edit template';
    els.saveTemplateFormBtn.textContent = 'Update template';
    els.cancelTemplateEditBtn.hidden = false;
    els.templateNameInput.value = template.name;
    els.templateContentInput.value = template.content;
    updateCharCount();
    els.templateNameInput.focus();
  }

  function renderTemplates() {
    const query = els.templateSearchInput.value.trim().toLowerCase();
    const filtered = templates.filter(
      (t) =>
        !query ||
        t.name.toLowerCase().includes(query) ||
        t.content.toLowerCase().includes(query)
    );

    els.templateCountBadge.textContent = `${templates.length} template${templates.length === 1 ? '' : 's'}`;

    if (!filtered.length) {
      els.templatesList.innerHTML = templates.length
        ? '<div class="library-empty">No saved templates match your search.</div>'
        : '<div class="library-empty">No saved templates yet. Create your first reusable message on the left.</div>';
      return;
    }

    els.templatesList.innerHTML = filtered
      .map((t) => {
        const varsHtml = (t.variables || []).length
          ? `<div class="library-tags">${t.variables
              .map((v) => `<span class="tag-pill">{{${escapeHtml(v)}}}</span>`)
              .join('')}</div>`
          : '';
        return `
          <article class="library-item" data-id="${escapeHtml(t.id)}">
            <div class="library-item-head">
              <div>
                <h4>${escapeHtml(t.name)}</h4>
                <span class="subtle">Updated ${formatTime(t.updatedAt || t.createdAt)}</span>
              </div>
              <div class="library-item-actions">
                <a class="btn btn-primary btn-sm" href="/create?template=${encodeURIComponent(t.id)}">Use in campaign</a>
                <button class="btn btn-secondary btn-sm" type="button" data-action="edit" data-id="${escapeHtml(t.id)}">Edit</button>
                <button class="icon-btn danger-icon" type="button" data-action="delete" data-id="${escapeHtml(t.id)}" title="Delete template" aria-label="Delete template">
                  <svg><use href="#i-trash"/></svg>
                </button>
              </div>
            </div>
            <p class="library-item-preview">${escapeHtml(t.content)}</p>
            ${varsHtml}
          </article>
        `;
      })
      .join('');
  }

  async function loadTemplates() {
    const data = await apiJson('/api/templates');
    templates = data.templates || [];
    renderTemplates();
  }

  document.querySelectorAll('.chip[data-var]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const token = chip.dataset.var;
      const start = els.templateContentInput.selectionStart ?? els.templateContentInput.value.length;
      const end = els.templateContentInput.selectionEnd ?? els.templateContentInput.value.length;
      els.templateContentInput.setRangeText(token, start, end, 'end');
      els.templateContentInput.focus();
      updateCharCount();
    });
  });

  els.templateContentInput.addEventListener('input', updateCharCount);
  els.templateSearchInput.addEventListener('input', renderTemplates);
  els.cancelTemplateEditBtn.addEventListener('click', resetForm);

  els.templateForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = els.templateNameInput.value.trim();
    const content = els.templateContentInput.value.trim();
    if (!name || !content) {
      showToast('Provide both a template name and message content.', 'error');
      return;
    }

    els.saveTemplateFormBtn.disabled = true;
    try {
      if (editingId) {
        await apiJson(`/api/templates/${editingId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, content }),
        });
        showToast(`Template “${name}” updated.`);
      } else {
        await apiJson('/api/templates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, content }),
        });
        showToast(`Template “${name}” saved.`);
      }
      resetForm();
      await loadTemplates();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      els.saveTemplateFormBtn.disabled = false;
    }
  });

  els.templatesList.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    const action = btn.dataset.action;
    const template = templates.find((t) => t.id === id);
    if (!template) return;

    if (action === 'edit') {
      startEdit(template);
    } else if (action === 'delete') {
      askConfirmation({
        title: 'Delete saved template?',
        message: `“${template.name}” will be removed from your template library. Existing campaigns are not affected.`,
        confirmLabel: 'Delete template',
        onConfirm: async () => {
          try {
            await apiJson(`/api/templates/${id}`, { method: 'DELETE' });
            if (editingId === id) resetForm();
            await loadTemplates();
            showToast('Template deleted.');
          } catch (err) {
            showToast(err.message, 'error');
          }
        },
      });
    }
  });

  (async function init() {
    updateCharCount();
    await initShared();
    try {
      await loadTemplates();
    } catch (err) {
      showToast(`Could not load templates: ${err.message}`, 'error');
    }
  })();
})();
