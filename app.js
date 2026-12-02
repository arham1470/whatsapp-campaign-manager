const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// Load .env before requiring internal modules that read process.env at startup
const envFilePath = path.join(__dirname, '.env');
if (typeof process.loadEnvFile === 'function' && fs.existsSync(envFilePath)) {
  process.loadEnvFile(envFilePath);
}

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
const {
  getPublicAiConfig,
  updateAiConfig,
  readMasterPrompt,
  writeMasterPrompt,
  listCourses,
  getCourse,
  createCourse,
  updateCourse,
  deleteCourse,
  listConversations,
  deleteConversation,
  isChatPaused,
  conversationsToCsv,
} = require('./lib/aiStore');
const {
  generateAmbassadorReply,
  testAiProvider,
  getProviderStatuses,
  clearProviderCooldown,
} = require('./lib/aiResponder');
const { generateLeadsPdfBuffer } = require('./lib/pdfReport');
const { assertAllowedUpload } = require('./lib/uploadUtils');
const { createRateLimiter } = require('./lib/rateLimit');
const {
  isAuthConfigured,
  verifyCredentials,
  createSessionToken,
  getSessionFromRequest,
  setSessionCookie,
  clearSessionCookie,
  requireApiAuth,
  requirePageAuth,
  requireSameOrigin,
} = require('./lib/auth');

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOADS_DIR = path.join(__dirname, 'uploads');

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 16 * 1024 * 1024,
    files: 2,
    fields: 25,
  },
});

const app = express();
const waService = new WhatsAppService();

app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : false);

const SIDEBAR_SCRIPT_HASH = crypto
  .createHash('sha256')
  .update("try{if(localStorage.getItem('wa_sidebar_collapsed')==='true')document.body.classList.add('sidebar-collapsed')}catch{}")
  .digest('base64');

const CSP_HEADER = [
  "default-src 'self'",
  `script-src 'self' 'sha256-${SIDEBAR_SCRIPT_HASH}'`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https://images.unsplash.com",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', CSP_HEADER);
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

/** Return a safe client-facing error message, hiding internal details in production. */
function safeErrorMessage(err, fallback = 'Request failed.') {
  if (!IS_PROD) {
    return err?.message || fallback;
  }
  if (err?.expose === true && err?.message) {
    return err.message;
  }
  return fallback;
}

app.use(express.json({ limit: '5mb' }));

const apiRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 120,
  keyPrefix: 'api-general',
});
const expensiveAiLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  keyPrefix: 'api-ai-expensive',
  message: 'Too many AI requests. Please wait a minute before trying again.',
});
const pdfExportLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 5,
  keyPrefix: 'api-pdf-export',
  message: 'Too many PDF export requests. Please wait a minute.',
});
const testMessageLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 10,
  keyPrefix: 'api-test-msg',
  message: 'Too many test message requests. Please wait a minute.',
});
const loginLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 8,
  keyPrefix: 'api-auth-login',
  message: 'Too many login attempts. Please wait 15 minutes and try again.',
});

app.use('/api', requireSameOrigin);
app.use('/api', apiRateLimiter);
app.use('/api/auth/login', loginLimiter);
app.use('/api/ai/simulate', expensiveAiLimiter);
app.use('/api/ai/providers/test', expensiveAiLimiter);
app.use('/api/ai/conversations/export-pdf', pdfExportLimiter);
app.use('/api/whatsapp/test-message', testMessageLimiter);

// --- Authentication routes (public) ---
app.get('/login', (req, res) => {
  if (getSessionFromRequest(req)) {
    return res.redirect('/dashboard');
  }
  res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
});

app.get('/api/auth/me', (req, res) => {
  const session = getSessionFromRequest(req);
  if (!session) {
    return res.json({ authenticated: false });
  }
  res.json({ authenticated: true, username: session.u });
});

app.post('/api/auth/login', (req, res) => {
  if (!isAuthConfigured()) {
    return res.status(503).json({
      error: 'Authentication is not configured on the server (set ADMIN_PASSWORD or ADMIN_PASSWORD_HASH).',
    });
  }
  const username = String(req.body?.username || '');
  const password = String(req.body?.password || '');
  if (!verifyCredentials(username, password)) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }
  const token = createSessionToken(username.trim());
  setSessionCookie(req, res, token);
  res.json({ ok: true, username: username.trim() });
});

app.post('/api/auth/logout', (req, res) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

// Prevent direct *.html access to protected app pages before static serving
app.use((req, res, next) => {
  if (req.path.endsWith('.html') && req.path !== '/index.html' && req.path !== '/login.html') {
    return requirePageAuth(req, res, next);
  }
  next();
});

app.use(express.static(PUBLIC_DIR, { dotfiles: 'deny' }));

// Require authentication for all remaining /api/* routes
app.use('/api', requireApiAuth);

app.get('/uploads/:filename', requireApiAuth, (req, res) => {
  const filename = String(req.params.filename || '');
  if (!/^[a-zA-Z0-9._-]+$/.test(filename) || filename.startsWith('.')) {
    return res.status(400).json({ error: 'Invalid filename.' });
  }
  const resolved = path.resolve(UPLOADS_DIR, filename);
  const baseDir = path.resolve(UPLOADS_DIR) + path.sep;
  if (!resolved.startsWith(baseDir) || !fs.existsSync(resolved)) {
    return res.status(404).json({ error: 'File not found.' });
  }
  const ext = path.extname(filename).toLowerCase();
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (ext === '.pdf') {
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  } else {
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
  }
  res.sendFile(resolved);
});

// --- Clean multi-page routes ---
const PAGE_ROUTES = {
  '/': 'index.html',
  '/dashboard': 'dashboard.html',
  '/create': 'create.html',
  '/history': 'history.html',
  '/monitor': 'monitor.html',
  '/templates': 'templates.html',
  '/contacts': 'contacts.html',
  '/ai': 'ai-assistant.html',
  '/docs': 'docs.html',
};

Object.entries(PAGE_ROUTES).forEach(([routePath, fileName]) => {
  if (routePath === '/') {
    app.get(routePath, (_req, res) => {
      res.sendFile(path.join(PUBLIC_DIR, fileName));
    });
  } else {
    app.get(routePath, requirePageAuth, (_req, res) => {
      res.sendFile(path.join(PUBLIC_DIR, fileName));
    });
  }
});

/** Save an uploaded image buffer to `uploads/` and return metadata. */
function saveUploadedPhoto(file) {
  if (!file) return null;
  const verified = assertAllowedUpload(file, { allowPdf: false, label: 'Uploaded photo' });
  const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${verified.ext}`;
  const fullPath = path.join(UPLOADS_DIR, filename);
  fs.writeFileSync(fullPath, file.buffer);
  return {
    filename,
    originalName: verified.safeOriginalName,
    mimetype: verified.mimetype,
    size: file.size,
    path: fullPath,
    url: `/uploads/${filename}`,
  };
}

/** Save an uploaded course brochure (image or PDF) to `uploads/` and return metadata. */
function saveUploadedBrochure(file) {
  if (!file) return null;
  const verified = assertAllowedUpload(file, { allowPdf: true, label: 'Course brochure' });
  const filename = `brochure-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${verified.ext}`;
  const fullPath = path.join(UPLOADS_DIR, filename);
  fs.writeFileSync(fullPath, file.buffer);
  return {
    filename,
    originalName: verified.safeOriginalName,
    mimetype: verified.mimetype,
    size: file.size,
    path: fullPath,
    url: `/uploads/${filename}`,
  };
}

// --- Server-Sent Events for real-time UI updates ---
const MAX_SSE_CLIENTS = 25;
const MAX_SSE_PER_IP = 5;
const activeSseByIp = new Map();
let activeSseTotal = 0;

app.get('/api/events', (req, res) => {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  const ipCount = activeSseByIp.get(ip) || 0;
  if (activeSseTotal >= MAX_SSE_CLIENTS || ipCount >= MAX_SSE_PER_IP) {
    return res.status(429).json({ error: 'Too many active event stream connections.' });
  }

  activeSseTotal += 1;
  activeSseByIp.set(ip, ipCount + 1);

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
  const onAiConversation = (payload) => sendEvent('aiConversation', payload);
  const onAiConfig = (payload) => sendEvent('aiConfig', payload);

  waService.on('status', onStatus);
  waService.on('campaign', onCampaign);
  waService.on('campaignDeleted', onCampaignDeleted);
  waService.on('aiConversation', onAiConversation);
  waService.on('aiConfig', onAiConfig);

  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 25000);

  let cleanedUp = false;
  req.on('close', () => {
    if (cleanedUp) return;
    cleanedUp = true;
    activeSseTotal = Math.max(0, activeSseTotal - 1);
    const cur = activeSseByIp.get(ip) || 0;
    if (cur <= 1) activeSseByIp.delete(ip);
    else activeSseByIp.set(ip, cur - 1);

    clearInterval(heartbeat);
    waService.off('status', onStatus);
    waService.off('campaign', onCampaign);
    waService.off('campaignDeleted', onCampaignDeleted);
    waService.off('aiConversation', onAiConversation);
    waService.off('aiConfig', onAiConfig);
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
    let verifiedPhotoFile = null;
    if (req.file) {
      const verified = assertAllowedUpload(req.file, { allowPdf: false, label: 'Test photo' });
      verifiedPhotoFile = {
        ...req.file,
        mimetype: verified.mimetype,
        originalname: verified.safeOriginalName,
      };
    }
    const result = await waService.sendTestMessage({
      phone: req.body.phone || '',
      defaultCountryCode: req.body.defaultCountryCode || '',
      template: req.body.template || '',
      photoFile: verifiedPhotoFile,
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
  const csv = contactListToCsv(contactList, { forExport: true });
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

// --- AI Campus Marketing Ambassador & Plain-Text Course Knowledge Base routes ---
app.get('/api/ai/config', (_req, res) => {
  res.json({
    config: getPublicAiConfig(),
    providerStatuses: getProviderStatuses(),
  });
});

app.put('/api/ai/config', (req, res) => {
  try {
    const config = updateAiConfig(req.body || {});
    if (Array.isArray(req.body?.providers)) {
      for (const p of config.providers || []) {
        clearProviderCooldown(p.id);
      }
    }
    const providerStatuses = getProviderStatuses();
    waService.emit('aiConfig', { config, providerStatuses });
    res.json({ config, providerStatuses });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/ai/providers/test', async (req, res) => {
  try {
    const result = await testAiProvider(req.body || {});
    res.json({ ...result, providerStatuses: getProviderStatuses() });
  } catch (err) {
    res.status(400).json({ error: err.message, providerStatuses: getProviderStatuses() });
  }
});

app.post('/api/ai/providers/:id/reset-cooldown', (req, res) => {
  clearProviderCooldown(req.params.id);
  res.json({ ok: true, providerStatuses: getProviderStatuses() });
});

app.get('/api/ai/prompt', (_req, res) => {
  res.json({ content: readMasterPrompt() });
});

app.put('/api/ai/prompt', (req, res) => {
  try {
    const content = writeMasterPrompt(req.body?.content);
    res.json({ content });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/ai/courses', (_req, res) => {
  res.json({ courses: listCourses() });
});

app.get('/api/ai/courses/:id', (req, res) => {
  const course = getCourse(req.params.id);
  if (!course) return res.status(404).json({ error: 'Course not found.' });
  res.json({ course });
});

app.post('/api/ai/courses', upload.single('brochure'), (req, res) => {
  try {
    const brochure = saveUploadedBrochure(req.file || null);
    const course = createCourse({
      title: req.body?.title,
      status: req.body?.status || 'open',
      details: req.body?.details,
      brochure,
    });
    res.status(201).json({ course });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/ai/courses/:id', upload.single('brochure'), (req, res) => {
  try {
    const brochure = saveUploadedBrochure(req.file || null);
    const removeBrochure = req.body?.removeBrochure === 'true' || req.body?.removeBrochure === true;
    const course = updateCourse(req.params.id, {
      title: req.body?.title,
      status: req.body?.status,
      details: req.body?.details,
      brochure,
      removeBrochure,
    });
    if (!course) return res.status(404).json({ error: 'Course not found.' });
    res.json({ course });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/ai/courses/:id', (req, res) => {
  const deleted = deleteCourse(req.params.id);
  if (!deleted) return res.status(404).json({ error: 'Course not found.' });
  res.json({ ok: true });
});

app.get('/api/ai/conversations', (_req, res) => {
  res.json({ conversations: listConversations() });
});

app.get('/api/ai/conversations/export', (_req, res) => {
  const csv = conversationsToCsv(listConversations());
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ai-leads-summary.csv"');
  res.send(csv);
});

app.get('/api/ai/conversations/export-pdf', async (req, res) => {
  try {
    const query = String(req.query.q || '').trim().toLowerCase();
    const condition = String(req.query.condition || 'all').trim();

    let items = listConversations();
    items = items.filter((c) => {
      const paused = isChatPaused(c);
      if (condition === 'needs_human' && !c.needsHuman) return false;
      if (condition === 'paused' && !paused) return false;
      if (
        condition !== 'all' &&
        condition !== 'needs_human' &&
        condition !== 'paused' &&
        (c.leadStage || 'new') !== condition
      ) {
        return false;
      }
      if (!query) return true;
      const lastUser = [...(c.messages || [])].reverse().find((m) => m.role === 'user');
      const hay = [
        c.name,
        c.phone,
        c.interestedCourse,
        c.summary || lastUser?.text || '',
        c.needsHumanReason,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(query);
    });

    const filterParts = [];
    if (condition !== 'all') filterParts.push(`Condition: ${condition}`);
    if (query) filterParts.push(`Search: "${req.query.q}"`);
    const filterLabel = filterParts.length ? filterParts.join(' · ') : 'All Inquiries';

    const pdfBuffer = await generateLeadsPdfBuffer({
      conversations: items,
      pupBrowser: waService.client?.pupBrowser || null,
      filterLabel,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="ai-leads-summary-a4.pdf"');
    res.send(pdfBuffer);
  } catch (err) {
    console.error('Failed to generate A4 PDF report:', err);
    res.status(500).json({ error: safeErrorMessage(err, 'Failed to generate PDF report.') });
  }
});

app.post('/api/ai/conversations/:chatId/pause', (req, res) => {
  const conversation = waService.pauseChatAi(decodeURIComponent(req.params.chatId));
  res.json({ conversation });
});

app.post('/api/ai/conversations/:chatId/resume', (req, res) => {
  const conversation = waService.resumeChatAi(decodeURIComponent(req.params.chatId));
  res.json({ conversation });
});

app.post('/api/ai/conversations/:chatId/resolve', (req, res) => {
  const conversation = waService.resolveChatNeedsHuman(decodeURIComponent(req.params.chatId));
  res.json({ conversation });
});

app.post('/api/ai/conversations/:chatId/reply', async (req, res) => {
  try {
    const conversation = await waService.sendManualChatReply(
      decodeURIComponent(req.params.chatId),
      req.body?.text
    );
    res.json({ conversation });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/ai/conversations/:chatId', (req, res) => {
  const deleted = deleteConversation(decodeURIComponent(req.params.chatId));
  if (!deleted) return res.status(404).json({ error: 'Conversation not found.' });
  res.json({ ok: true });
});

app.post('/api/ai/simulate', async (req, res) => {
  try {
    const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
    const result = await generateAmbassadorReply({
      historyMessages: messages,
      campaignContext: String(req.body?.campaignContext || ''),
      studentName: String(req.body?.studentName || 'Test Student'),
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.use((err, _req, res, _next) => {
  console.error('Unhandled request error:', err);
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'Uploaded file exceeds the 16 MB size limit.' });
  }
  const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
  res.status(status).json({ error: safeErrorMessage(err, 'Internal server error.') });
});

app.listen(PORT, () => {
  console.log(`WhatsApp Management UI running at http://localhost:${PORT}`);
});
