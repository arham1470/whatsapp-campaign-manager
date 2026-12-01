(() => {
  const {
    $,
    escapeHtml,
    number,
    formatBytes,
    apiJson,
    showToast,
    setFlashToast,
    initShared,
  } = window.WAManager;

  const els = {
    campaignForm: $('campaignForm'),
    campaignName: $('campaignName'),
    savedContactListSelect: $('savedContactListSelect'),
    saveContactListBtn: $('saveContactListBtn'),
    saveContactListRow: $('saveContactListRow'),
    newContactListName: $('newContactListName'),
    confirmSaveContactListBtn: $('confirmSaveContactListBtn'),
    cancelSaveContactListBtn: $('cancelSaveContactListBtn'),
    selectedListBanner: $('selectedListBanner'),
    selectedListName: $('selectedListName'),
    selectedListMeta: $('selectedListMeta'),
    clearSelectedListBtn: $('clearSelectedListBtn'),
    contactsFile: $('contactsFile'),
    contactDropzone: $('contactDropzone'),
    contactsFileName: $('contactsFileName'),
    defaultCountryCode: $('defaultCountryCode'),
    numbersText: $('numbersText'),
    previewImportBtn: $('previewImportBtn'),
    importStats: $('importStats'),
    importTotal: $('importTotal'),
    importValid: $('importValid'),
    importInvalid: $('importInvalid'),
    importDuplicates: $('importDuplicates'),
    templateInput: $('templateInput'),
    savedTemplateSelect: $('savedTemplateSelect'),
    saveTemplateBtn: $('saveTemplateBtn'),
    saveTemplateRow: $('saveTemplateRow'),
    newTemplateName: $('newTemplateName'),
    confirmSaveTemplateBtn: $('confirmSaveTemplateBtn'),
    cancelSaveTemplateBtn: $('cancelSaveTemplateBtn'),
    characterCount: $('characterCount'),
    photoInput: $('photoInput'),
    photoDropzone: $('photoDropzone'),
    photoFileName: $('photoFileName'),
    photoFileMeta: $('photoFileMeta'),
    clearPhotoBtn: $('clearPhotoBtn'),
    previewPhoto: $('previewPhoto'),
    previewCaption: $('previewCaption'),
    previewTime: $('previewTime'),
    minDelaySec: $('minDelaySec'),
    maxDelaySec: $('maxDelaySec'),
    createBtn: $('createBtn'),
    createAndStartBtn: $('createAndStartBtn'),
    testPhoneInput: $('testPhoneInput'),
    useMyNumberBtn: $('useMyNumberBtn'),
    sendTestBtn: $('sendTestBtn'),
    testSendHint: $('testSendHint'),
  };

  let sampleRecipient = { name: 'John', phone: '919876543210', variables: {} };
  let connectedNumber = '';
  let savedTemplates = [];
  let savedContactLists = [];
  let selectedContactListId = '';

  function renderTemplatePreview() {
    const raw = els.templateInput.value;
    const vars = {
      name: sampleRecipient.name || 'Customer',
      phone: sampleRecipient.phone || '919876543210',
      ...(sampleRecipient.variables || {}),
    };
    const rendered = raw.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
      const match = Object.keys(vars).find((item) => item.toLowerCase() === key.toLowerCase());
      return match === undefined ? '' : String(vars[match] ?? '');
    });

    const hasPhoto = !els.previewPhoto.hidden;
    els.previewCaption.textContent = rendered || (hasPhoto ? '(Photo only, no caption)' : 'Your message will appear here...');
    els.previewCaption.classList.toggle('preview-placeholder', !rendered);
    els.characterCount.textContent = `${raw.length} character${raw.length === 1 ? '' : 's'}`;
    els.previewTime.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function setContactsFile(file) {
    if (!file) {
      els.contactsFileName.textContent = 'CSV columns can include phone, name, and custom variables';
      return;
    }
    els.contactsFileName.textContent = `${file.name} · ${formatBytes(file.size)}`;
  }

  function setPhoto(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Please choose an image file.', 'error');
      els.photoInput.value = '';
      return;
    }
    els.photoFileName.textContent = file.name;
    els.photoFileMeta.textContent = `${file.type || 'Image'} · ${formatBytes(file.size)}`;
    const reader = new FileReader();
    reader.onload = () => {
      els.previewPhoto.src = reader.result;
      els.previewPhoto.hidden = false;
      els.clearPhotoBtn.hidden = false;
      renderTemplatePreview();
    };
    reader.readAsDataURL(file);
  }

  function bindDropzone(zone, input, callback) {
    ['dragenter', 'dragover'].forEach((eventName) =>
      zone.addEventListener(eventName, (e) => {
        e.preventDefault();
        zone.classList.add('is-dragging');
      })
    );
    ['dragleave', 'drop'].forEach((eventName) =>
      zone.addEventListener(eventName, (e) => {
        e.preventDefault();
        zone.classList.remove('is-dragging');
      })
    );
    zone.addEventListener('drop', (e) => {
      const file = e.dataTransfer.files[0];
      if (!file) return;
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      callback(file);
    });
  }

  async function previewImport() {
    const formData = new FormData();
    if (selectedContactListId) formData.append('contactListId', selectedContactListId);
    if (els.contactsFile.files[0]) formData.append('contactsFile', els.contactsFile.files[0]);
    formData.append('numbersText', els.numbersText.value);
    formData.append('defaultCountryCode', els.defaultCountryCode.value);

    els.previewImportBtn.disabled = true;
    els.previewImportBtn.textContent = 'Checking…';
    try {
      const data = await apiJson('/api/import-preview', { method: 'POST', body: formData });
      const total = data.totalValid + data.invalidCount + data.duplicateCount;
      els.importTotal.textContent = number(total);
      els.importValid.textContent = number(data.totalValid);
      els.importInvalid.textContent = number(data.invalidCount);
      els.importDuplicates.textContent = number(data.duplicateCount);
      els.importStats.hidden = false;

      if (data.sample?.[0]) {
        sampleRecipient = data.sample[0];
        renderTemplatePreview();
      }
      showToast(`${data.totalValid} valid contact${data.totalValid === 1 ? '' : 's'} found.`);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      els.previewImportBtn.disabled = false;
      els.previewImportBtn.textContent = 'Check numbers';
    }
  }

  function buildCampaignFormData() {
    const formData = new FormData();
    ['name', 'template', 'defaultCountryCode', 'numbersText', 'minDelaySec', 'maxDelaySec'].forEach((field) => {
      formData.append(field, els.campaignForm.elements[field].value);
    });
    if (selectedContactListId) formData.append('contactListId', selectedContactListId);
    if (els.contactsFile.files[0]) formData.append('contactsFile', els.contactsFile.files[0]);
    if (els.photoInput.files[0]) formData.append('photo', els.photoInput.files[0]);
    return formData;
  }

  async function handleCreateCampaign(startImmediately) {
    if (Number(els.maxDelaySec.value) < Number(els.minDelaySec.value)) {
      showToast('Maximum delay must be equal to or greater than minimum delay.', 'error');
      els.maxDelaySec.focus();
      return;
    }
    if (!els.templateInput.value.trim() && !els.photoInput.files[0]) {
      showToast('Add a message or an image before creating the campaign.', 'error');
      els.templateInput.focus();
      return;
    }

    els.createBtn.disabled = true;
    els.createAndStartBtn.disabled = true;
    const originalLabel = els.createAndStartBtn.innerHTML;
    if (startImmediately) els.createAndStartBtn.textContent = 'Creating…';
    else els.createBtn.textContent = 'Saving…';

    try {
      const created = await apiJson('/api/campaigns', { method: 'POST', body: buildCampaignFormData() });
      const id = created.campaign.id;

      if (startImmediately) {
        await apiJson(`/api/campaigns/${id}/start`, { method: 'POST' });
        setFlashToast(`Campaign “${created.campaign.name}” started for ${created.importSummary.valid} recipients.`);
        window.location.href = `/monitor?campaign=${encodeURIComponent(id)}`;
      } else {
        setFlashToast(`Campaign “${created.campaign.name}” saved as a draft.`);
        window.location.href = '/history';
      }
    } catch (err) {
      showToast(err.message, 'error');
      els.createBtn.disabled = false;
      els.createAndStartBtn.disabled = false;
      els.createBtn.textContent = 'Save draft';
      els.createAndStartBtn.innerHTML = originalLabel;
    }
  }

  async function sendTestMessage() {
    const phone = els.testPhoneInput.value.trim();
    if (!phone) {
      showToast('Enter a phone number to receive the test message.', 'error');
      els.testPhoneInput.focus();
      return;
    }
    if (!els.templateInput.value.trim() && !els.photoInput.files[0]) {
      showToast('Add a message or an image before sending a test.', 'error');
      els.templateInput.focus();
      return;
    }

    const formData = new FormData();
    formData.append('phone', phone);
    formData.append('defaultCountryCode', els.defaultCountryCode.value);
    formData.append('template', els.templateInput.value);
    formData.append(
      'sampleVariables',
      JSON.stringify({
        name: sampleRecipient.name || 'Customer',
        phone: sampleRecipient.phone || '919876543210',
        ...(sampleRecipient.variables || {}),
      })
    );
    if (els.photoInput.files[0]) formData.append('photo', els.photoInput.files[0]);

    const originalHtml = els.sendTestBtn.innerHTML;
    els.sendTestBtn.disabled = true;
    els.sendTestBtn.textContent = 'Sending…';
    try {
      const result = await apiJson('/api/whatsapp/test-message', { method: 'POST', body: formData });
      showToast(`Test message sent to +${result.phone}.`);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      els.sendTestBtn.disabled = false;
      els.sendTestBtn.innerHTML = originalHtml;
    }
  }

  function renderSavedTemplatesSelect(selectedId = '') {
    if (!els.savedTemplateSelect) return;
    const options = savedTemplates
      .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`)
      .join('');
    els.savedTemplateSelect.innerHTML = `<option value="">Load a saved template…</option>${options}`;
    if (selectedId) els.savedTemplateSelect.value = selectedId;
  }

  function applySavedTemplate(id) {
    const template = savedTemplates.find((t) => t.id === id);
    if (!template) return;
    els.templateInput.value = template.content;
    renderTemplatePreview();
    showToast(`Loaded template “${template.name}”.`);
  }

  async function loadSavedTemplates(preselectId = '') {
    try {
      const data = await apiJson('/api/templates');
      savedTemplates = data.templates || [];
      renderSavedTemplatesSelect(preselectId);
      if (preselectId) {
        applySavedTemplate(preselectId);
      }
    } catch {
      // Non-fatal if library fails to load
    }
  }

  async function saveCurrentAsTemplate() {
    const content = els.templateInput.value.trim();
    if (!content) {
      showToast('Write a message template before saving.', 'error');
      els.templateInput.focus();
      return;
    }
    const name = els.newTemplateName.value.trim();
    if (!name) {
      showToast('Enter a name for the template.', 'error');
      els.newTemplateName.focus();
      return;
    }

    els.confirmSaveTemplateBtn.disabled = true;
    try {
      const data = await apiJson('/api/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, content }),
      });
      savedTemplates.unshift(data.template);
      renderSavedTemplatesSelect(data.template.id);
      els.newTemplateName.value = '';
      els.saveTemplateRow.hidden = true;
      showToast(`Saved template “${data.template.name}”.`);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      els.confirmSaveTemplateBtn.disabled = false;
    }
  }

  function renderSavedContactListsSelect(selectedId = '') {
    if (!els.savedContactListSelect) return;
    const options = savedContactLists
      .map((list) => `<option value="${escapeHtml(list.id)}">${escapeHtml(list.name)} (${number(list.count)})</option>`)
      .join('');
    els.savedContactListSelect.innerHTML = `<option value="">Choose a saved contact list…</option>${options}`;
    if (selectedId) els.savedContactListSelect.value = selectedId;
  }

  function applySavedContactList(id, { announce = true } = {}) {
    const list = savedContactLists.find((item) => item.id === id);
    if (!list) {
      selectedContactListId = '';
      if (els.selectedListBanner) els.selectedListBanner.hidden = true;
      return;
    }
    selectedContactListId = list.id;
    if (els.savedContactListSelect) els.savedContactListSelect.value = list.id;
    if (!els.defaultCountryCode.value.trim() && list.defaultCountryCode) {
      els.defaultCountryCode.value = list.defaultCountryCode;
    }
    if (els.selectedListBanner) {
      els.selectedListName.textContent = `Using list: ${list.name}`;
      els.selectedListMeta.textContent = `${number(list.count)} contact${list.count === 1 ? '' : 's'}${(list.fields || []).length ? ` · fields: ${list.fields.join(', ')}` : ''}`;
      els.selectedListBanner.hidden = false;
    }
    if (announce) {
      showToast(`Selected contact list “${list.name}”.`);
    }
    previewImport();
  }

  function clearSelectedContactList() {
    selectedContactListId = '';
    if (els.savedContactListSelect) els.savedContactListSelect.value = '';
    if (els.selectedListBanner) els.selectedListBanner.hidden = true;
    if (els.contactsFile.files[0] || els.numbersText.value.trim()) {
      previewImport();
    } else if (els.importStats) {
      els.importStats.hidden = true;
    }
  }

  async function loadSavedContactLists(preselectId = '') {
    try {
      const data = await apiJson('/api/contact-lists');
      savedContactLists = data.contactLists || [];
      renderSavedContactListsSelect(preselectId);
      if (preselectId) {
        applySavedContactList(preselectId, { announce: true });
      }
    } catch {
      // Non-fatal if library fails to load
    }
  }

  async function saveCurrentAsContactList() {
    if (!els.contactsFile.files[0] && !els.numbersText.value.trim()) {
      showToast('Upload a file or paste numbers before saving a contact list.', 'error');
      els.numbersText.focus();
      return;
    }
    const name = els.newContactListName.value.trim();
    if (!name) {
      showToast('Enter a name for the contact list.', 'error');
      els.newContactListName.focus();
      return;
    }

    const formData = new FormData();
    formData.append('name', name);
    formData.append('defaultCountryCode', els.defaultCountryCode.value.trim());
    formData.append('numbersText', els.numbersText.value);
    if (els.contactsFile.files[0]) {
      formData.append('contactsFile', els.contactsFile.files[0]);
    }

    els.confirmSaveContactListBtn.disabled = true;
    try {
      const data = await apiJson('/api/contact-lists', { method: 'POST', body: formData });
      savedContactLists.unshift(data.contactList);
      renderSavedContactListsSelect(data.contactList.id);
      els.newContactListName.value = '';
      els.saveContactListRow.hidden = true;
      showToast(`Saved contact list “${data.contactList.name}” (${data.importSummary.valid} valid).`);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      els.confirmSaveContactListBtn.disabled = false;
    }
  }

  function updateTestSendStatus(snapshot) {
    connectedNumber = snapshot?.account?.number || '';
    if (els.useMyNumberBtn) {
      els.useMyNumberBtn.hidden = !connectedNumber;
    }
    if (els.testSendHint) {
      els.testSendHint.textContent =
        snapshot?.status === 'ready'
          ? 'Sends with the preview data above before launching.'
          : 'Connect WhatsApp first to send a live test message.';
    }
  }

  els.templateInput.addEventListener('input', renderTemplatePreview);
  els.savedTemplateSelect?.addEventListener('change', () => {
    if (els.savedTemplateSelect.value) {
      applySavedTemplate(els.savedTemplateSelect.value);
    }
  });
  els.saveTemplateBtn?.addEventListener('click', () => {
    if (!els.templateInput.value.trim()) {
      showToast('Write a message template first before saving.', 'error');
      els.templateInput.focus();
      return;
    }
    els.saveTemplateRow.hidden = false;
    if (!els.newTemplateName.value && els.campaignName.value.trim()) {
      els.newTemplateName.value = els.campaignName.value.trim();
    }
    els.newTemplateName.focus();
  });
  els.cancelSaveTemplateBtn?.addEventListener('click', () => {
    els.saveTemplateRow.hidden = true;
    els.newTemplateName.value = '';
  });
  els.confirmSaveTemplateBtn?.addEventListener('click', saveCurrentAsTemplate);
  els.newTemplateName?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveCurrentAsTemplate();
    }
  });
  document.querySelectorAll('.chip[data-var]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const token = chip.dataset.var;
      const start = els.templateInput.selectionStart ?? els.templateInput.value.length;
      const end = els.templateInput.selectionEnd ?? els.templateInput.value.length;
      els.templateInput.setRangeText(token, start, end, 'end');
      els.templateInput.focus();
      renderTemplatePreview();
    });
  });

  els.contactsFile.addEventListener('change', () => {
    setContactsFile(els.contactsFile.files[0]);
    if (els.contactsFile.files[0]) previewImport();
  });
  bindDropzone(els.contactDropzone, els.contactsFile, (file) => {
    setContactsFile(file);
    previewImport();
  });

  els.photoInput.addEventListener('change', () => setPhoto(els.photoInput.files[0]));
  bindDropzone(els.photoDropzone, els.photoInput, setPhoto);

  els.clearPhotoBtn.addEventListener('click', () => {
    els.photoInput.value = '';
    els.previewPhoto.hidden = true;
    els.previewPhoto.removeAttribute('src');
    els.clearPhotoBtn.hidden = true;
    els.photoFileName.textContent = 'Choose an image';
    els.photoFileMeta.textContent = 'JPG, PNG, WebP or GIF · max 16 MB';
    renderTemplatePreview();
  });

  els.previewImportBtn.addEventListener('click', previewImport);
  els.savedContactListSelect?.addEventListener('change', () => {
    const id = els.savedContactListSelect.value;
    if (id) applySavedContactList(id);
    else clearSelectedContactList();
  });
  els.clearSelectedListBtn?.addEventListener('click', clearSelectedContactList);
  els.saveContactListBtn?.addEventListener('click', () => {
    if (!els.contactsFile.files[0] && !els.numbersText.value.trim()) {
      showToast('Upload a file or paste numbers first before saving a list.', 'error');
      els.numbersText.focus();
      return;
    }
    els.saveContactListRow.hidden = false;
    if (!els.newContactListName.value && els.campaignName.value.trim()) {
      els.newContactListName.value = `${els.campaignName.value.trim()} contacts`;
    }
    els.newContactListName.focus();
  });
  els.cancelSaveContactListBtn?.addEventListener('click', () => {
    els.saveContactListRow.hidden = true;
    els.newContactListName.value = '';
  });
  els.confirmSaveContactListBtn?.addEventListener('click', saveCurrentAsContactList);
  els.newContactListName?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveCurrentAsContactList();
    }
  });
  els.useMyNumberBtn?.addEventListener('click', () => {
    if (!connectedNumber) return;
    els.testPhoneInput.value = `+${connectedNumber}`;
    els.testPhoneInput.focus();
  });
  els.sendTestBtn?.addEventListener('click', sendTestMessage);
  els.testPhoneInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      sendTestMessage();
    }
  });
  els.campaignForm.addEventListener('submit', (e) => {
    e.preventDefault();
    handleCreateCampaign(false);
  });
  els.createAndStartBtn.addEventListener('click', () => handleCreateCampaign(true));

  renderTemplatePreview();
  const urlParams = new URLSearchParams(window.location.search);
  loadSavedTemplates(urlParams.get('template') || '');
  loadSavedContactLists(urlParams.get('list') || '');
  initShared({ onStatus: updateTestSendStatus });
})();
