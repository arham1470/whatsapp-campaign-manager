const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const { WhatsAppService } = require('./lib/whatsappService');
const {
  parseRecipientsInput,
  summarizeCampaign,
  getCampaignStats,
  exportCampaignCsv,
} = require('./lib/campaignStore');
const {
  listTemplates,
  getTemplate,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  listContactLists,
  getContactList,
  createContactList,
  updateContactList,
  deleteContactList,
  contactListToCsv,
} = require('./lib/libraryStore');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOADS_DIR = path.join(__dirname, 'uploads');

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 16 * 1024 * 1024 },
});

const app = express();
const waService = new WhatsAppService();

app.use(express.json({ limit: '5mb' }));
app.use(express.static(PUBLIC_DIR));
app.use('/uploads', express.static(UPLOADS_DIR));

// --- Clean multi-page routes ---
const PAGE_ROUTES = {
  '/': 'index.html',
  '/dashboard': 'dashboard.html',
  '/create': 'create.html',
  '/history': 'history.html',
  '/monitor': 'monitor.html',
  '/templates': 'templates.html',
  '/contacts': 'contacts.html',
  '/docs': 'docs.html',
};

Object.entries(PAGE_ROUTES).forEach(([routePath, fileName]) => {
  app.get(routePath, (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, fileName));
  });
});

/** Save an uploaded image buffer to `uploads/` and return metadata. */
function saveUploadedPhoto(file) {
  if (!file) return null;
  if (!file.mimetype || !file.mimetype.startsWith('image/')) {
    throw new Error('Uploaded photo must be an image file (JPG, PNG, WebP, GIF).');
  }
  const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
  const filename = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const fullPath = path.join(UPLOADS_DIR, filename);
  fs.writeFileSync(fullPath, file.buffer);
  return {
    filename,
    originalName: file.originalname,
    mimetype: file.mimetype,
    size: file.size,
    path: fullPath,
    url: `/uploads/${filename}`,
  };
}

// --- Server-Sent Events for real-time UI updates ---
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  sendEvent('status', waService.getStatusSnapshot());

  const onStatus = (snapshot) => sendEvent('status', snapshot);
  const onCampaign = (payload) => sendEvent('campaign', payload);
  const onCampaignDeleted = (payload) => sendEvent('campaignDeleted', payload);

  waService.on('status', onStatus);
  waService.on('campaign', onCampaign);
  waService.on('campaignDeleted', onCampaignDeleted);

  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    waService.off('status', onStatus);
    waService.off('campaign', onCampaign);
    waService.off('campaignDeleted', onCampaignDeleted);
  });
});

// --- WhatsApp session routes ---
app.get('/api/status', (_req, res) => {
  res.json(waService.getStatusSnapshot());
});

app.post('/api/whatsapp/restart', async (_req, res) => {
  await waService.restartClient();
  res.json({ ok: true });
});

app.post('/api/whatsapp/logout', async (_req, res) => {
  await waService.logoutClient();
  res.json({ ok: true });
});

app.post('/api/whatsapp/test-message', upload.single('photo'), async (req, res) => {
  try {
    let sampleVariables = {};
    if (req.body.sampleVariables) {
      try {
        sampleVariables = JSON.parse(req.body.sampleVariables);
      } catch {
        sampleVariables = {};
      }
    }
    const result = await waService.sendTestMessage({
      phone: req.body.phone || '',
      defaultCountryCode: req.body.defaultCountryCode || '',
      template: req.body.template || '',
      photoFile: req.file || null,
      sampleVariables,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/** Build merged recipient import input from an optional saved list, uploaded file, and pasted text. */
function collectRecipientsFromRequest({ contactListId = '', file = null, numbersText = '', defaultCountryCode = '' }) {
  let listCsvText = '';
  let effectiveCc = String(defaultCountryCode || '').trim();

  if (contactListId) {
    const savedList = getContactList(String(contactListId).trim());
    if (!savedList) {
      throw new Error('Selected contact list was not found.');
    }
    listCsvText = contactListToCsv(savedList);
    if (!effectiveCc && savedList.defaultCountryCode) {
      effectiveCc = savedList.defaultCountryCode;
    }
  }

  const fileText = file ? file.buffer.toString('utf8') : '';
  const manualText = [fileText, numbersText || ''].filter(Boolean).join('\n');

  if (!listCsvText) {
    return parseRecipientsInput({ rawText: manualText, defaultCountryCode: effectiveCc });
  }

  const listParsed = parseRecipientsInput({ rawText: listCsvText, defaultCountryCode: effectiveCc });
  if (!manualText.trim()) {
    return listParsed;
  }

  const manualParsed = parseRecipientsInput({ rawText: manualText, defaultCountryCode: effectiveCc });
  const seen = new Set(listParsed.recipients.map((r) => r.phone));
  let duplicateCount = listParsed.duplicateCount + manualParsed.duplicateCount;
  const merged = [...listParsed.recipients];

  for (const r of manualParsed.recipients) {
    if (seen.has(r.phone)) {
      duplicateCount += 1;
    } else {
      seen.add(r.phone);
      merged.push(r);
    }
  }

  return {
    recipients: merged,
    invalidCount: listParsed.invalidCount + manualParsed.invalidCount,
    duplicateCount,
  };
}

// --- Import preview route ---
app.post(
  '/api/import-preview',
  upload.single('contactsFile'),
  (req, res) => {
    try {
      const result = collectRecipientsFromRequest({
        contactListId: req.body.contactListId || '',
        file: req.file || null,
        numbersText: req.body.numbersText || '',
        defaultCountryCode: req.body.defaultCountryCode || '',
      });
      res.json({
        totalValid: result.recipients.length,
        invalidCount: result.invalidCount,
        duplicateCount: result.duplicateCount,
        sample: result.recipients.slice(0, 10),
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

// --- Campaign management & tracking routes ---
app.get('/api/campaigns', (_req, res) => {
  res.json({ campaigns: waService.listCampaignSummaries() });
});

app.get('/api/campaigns/:id', (req, res) => {
  const campaign = waService.getCampaign(req.params.id);
  if (!campaign) {
    return res.status(404).json({ error: 'Campaign not found.' });
  }
  res.json({
    ...summarizeCampaign(campaign),
    recipients: campaign.recipients,
  });
});

app.post(
  '/api/campaigns',
  upload.fields([
    { name: 'photo', maxCount: 1 },
    { name: 'contactsFile', maxCount: 1 },
  ]),
  (req, res) => {
    try {
      const name = String(req.body.name || '').trim() || `Campaign ${new Date().toLocaleString()}`;
      const template = String(req.body.template || '').trim();
      const defaultCountryCode = String(req.body.defaultCountryCode || '').trim();
      const minDelaySec = Math.max(1, Number(req.body.minDelaySec) || 5);
      const maxDelaySec = Math.max(minDelaySec, Number(req.body.maxDelaySec) || 10);

      const photoFile = req.files?.photo?.[0] || null;
      const contactsFile = req.files?.contactsFile?.[0] || null;

      if (!template && !photoFile) {
        return res.status(400).json({ error: 'Provide a message template or a photo.' });
      }

      const parsed = collectRecipientsFromRequest({
        contactListId: req.body.contactListId || '',
        file: contactsFile,
        numbersText: req.body.numbersText || '',
        defaultCountryCode,
      });

      if (parsed.recipients.length === 0) {
        return res.status(400).json({
          error: 'No valid phone numbers found. Include country code or set a Default Country Code.',
        });
      }

      const media = saveUploadedPhoto(photoFile);
      const campaign = {
        id: crypto.randomUUID(),
        name,
        template,
        media,
        defaultCountryCode,
        minDelaySec,
        maxDelaySec,
        status: 'draft',
        createdAt: new Date().toISOString(),
        startedAt: null,
        completedAt: null,
        recipients: parsed.recipients,
      };

      waService.addCampaign(campaign);

      res.status(201).json({
        campaign: summarizeCampaign(campaign),
        importSummary: {
          valid: parsed.recipients.length,
          invalid: parsed.invalidCount,
          duplicates: parsed.duplicateCount,
        },
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  }
);

app.post('/api/campaigns/:id/start', async (req, res) => {
  try {
    const campaign = await waService.startCampaign(req.params.id);
    res.json({ campaign: summarizeCampaign(campaign) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/campaigns/:id/pause', (req, res) => {
  try {
    const campaign = waService.pauseCampaign(req.params.id);
    res.json({ campaign: summarizeCampaign(campaign) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/campaigns/:id/stop', (req, res) => {
  try {
    const campaign = waService.stopCampaign(req.params.id);
    res.json({ campaign: summarizeCampaign(campaign) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/campaigns/:id', (req, res) => {
  try {
    const deleted = waService.deleteCampaign(req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: 'Campaign not found.' });
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/campaigns/:id/export', (req, res) => {
  const campaign = waService.getCampaign(req.params.id);
  if (!campaign) {
    return res.status(404).json({ error: 'Campaign not found.' });
  }
  const csv = exportCampaignCsv(campaign);
  const safeName = campaign.name.replace(/[^a-zA-Z0-9_-]+/g, '_');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}-tracking.csv"`);
  res.send(csv);
});

app.get('/api/campaigns/:id/stats', (req, res) => {
  const campaign = waService.getCampaign(req.params.id);
  if (!campaign) {
    return res.status(404).json({ error: 'Campaign not found.' });
  }
  res.json({ stats: getCampaignStats(campaign) });
});

// --- Saved message templates routes ---
app.get('/api/templates', (_req, res) => {
  res.json({ templates: listTemplates() });
});

app.get('/api/templates/:id', (req, res) => {
  const template = getTemplate(req.params.id);
  if (!template) {
    return res.status(404).json({ error: 'Template not found.' });
  }
  res.json({ template });
});

app.post('/api/templates', (req, res) => {
  try {
    const template = createTemplate({
      name: req.body?.name,
      content: req.body?.content,
    });
    res.status(201).json({ template });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/templates/:id', (req, res) => {
  try {
    const template = updateTemplate(req.params.id, {
      name: req.body?.name,
      content: req.body?.content,
    });
    if (!template) {
      return res.status(404).json({ error: 'Template not found.' });
    }
    res.json({ template });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/templates/:id', (req, res) => {
  const deleted = deleteTemplate(req.params.id);
  if (!deleted) {
    return res.status(404).json({ error: 'Template not found.' });
  }
  res.json({ ok: true });
});

// --- Saved contact lists routes ---
app.get('/api/contact-lists', (_req, res) => {
  res.json({ contactLists: listContactLists() });
});

app.get('/api/contact-lists/:id', (req, res) => {
  const contactList = getContactList(req.params.id);
  if (!contactList) {
    return res.status(404).json({ error: 'Contact list not found.' });
  }
  res.json({ contactList });
});

app.get('/api/contact-lists/:id/export', (req, res) => {
  const contactList = getContactList(req.params.id);
  if (!contactList) {
    return res.status(404).json({ error: 'Contact list not found.' });
  }
  const csv = contactListToCsv(contactList);
  const safeName = contactList.name.replace(/[^a-zA-Z0-9_-]+/g, '_');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}-contacts.csv"`);
  res.send(csv);
});

app.post('/api/contact-lists', upload.single('contactsFile'), (req, res) => {
  try {
    const fileText = req.file ? req.file.buffer.toString('utf8') : '';
    const rawText = [fileText, req.body?.numbersText || ''].filter(Boolean).join('\n');
    const result = createContactList({
      name: req.body?.name,
      rawText,
      defaultCountryCode: req.body?.defaultCountryCode || '',
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/contact-lists/:id', upload.single('contactsFile'), (req, res) => {
  try {
    const fileText = req.file ? req.file.buffer.toString('utf8') : '';
    const rawText = [fileText, req.body?.numbersText || ''].filter(Boolean).join('\n');
    const result = updateContactList(req.params.id, {
      name: req.body?.name,
      rawText,
      defaultCountryCode: req.body?.defaultCountryCode,
    });
    if (!result) {
      return res.status(404).json({ error: 'Contact list not found.' });
    }
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/contact-lists/:id', (req, res) => {
  const deleted = deleteContactList(req.params.id);
  if (!deleted) {
    return res.status(404).json({ error: 'Contact list not found.' });
  }
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`WhatsApp Management UI running at http://localhost:${PORT}`);
});
