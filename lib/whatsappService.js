const fs = require('node:fs');
const path = require('node:path');
const EventEmitter = require('node:events');
const QRCode = require('qrcode');
const qrcodeTerminal = require('qrcode-terminal');
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const {
  loadCampaigns,
  saveCampaigns,
  normalizePhone,
  renderTemplate,
  summarizeCampaign,
} = require('./campaignStore');
const {
  getAiConfig,
  resolveApiKey,
  getCourse,
  getConversation,
  upsertConversation,
  isChatPaused,
} = require('./aiStore');
const { generateAmbassadorReply } = require('./aiResponder');

const AUTH_DIR = path.join(__dirname, '..', '.wwebjs_auth');

const browserCandidates = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);

class WhatsAppService extends EventEmitter {
  constructor() {
    super();
    this.campaigns = loadCampaigns();
    this.resetInterruptedStates();

    this.status = 'initializing'; // initializing | qr | authenticated | ready | disconnected | auth_failure
    this.qrDataUrl = null;
    this.lastError = null;
    this.account = null;

    this.activeCampaignId = null;
    this.runSignal = null; // 'pause' | 'stop' | null
    this.sleepCancel = null;

    this.botSentMessageIds = new Set();
    this.recentBotSends = []; // { chatId, digits, text, expiresAt }
    this.pendingIncoming = new Map(); // chatId -> { timer, lines, phone, name }
    this.processingChats = new Set();

    this.client = null;
    this.initClient();
  }

  /** Reset any campaigns left in 'running' or 'sending' state after an unexpected restart. */
  resetInterruptedStates() {
    let changed = false;
    for (const c of this.campaigns) {
      if (c.status === 'running') {
        c.status = 'paused';
        changed = true;
      }
      for (const r of c.recipients) {
        if (r.status === 'sending') {
          r.status = 'pending';
          changed = true;
        }
      }
    }
    if (changed) {
      saveCampaigns(this.campaigns);
    }
  }

  /** Create and initialize a new whatsapp-web.js Client instance. */
  initClient() {
    const executablePath = browserCandidates.find((candidate) => fs.existsSync(candidate));
    this.status = 'initializing';
    this.qrDataUrl = null;
    this.lastError = null;
    this.account = null;
    this.emitStatus();

    const client = new Client({
      authStrategy: new LocalAuth(),
      ...(executablePath ? { puppeteer: { executablePath } } : {}),
    });

    client.on('qr', async (qr) => {
      this.status = 'qr';
      this.lastError = null;
      qrcodeTerminal.generate(qr, { small: true });
      try {
        this.qrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 2 });
      } catch {
        this.qrDataUrl = null;
      }
      this.emitStatus();
    });

    client.on('authenticated', () => {
      this.status = 'authenticated';
      this.qrDataUrl = null;
      this.lastError = null;
      this.emitStatus();
    });

    client.on('ready', () => {
      this.status = 'ready';
      this.qrDataUrl = null;
      this.lastError = null;
      this.account = client.info
        ? {
            pushname: client.info.pushname || '',
            number: client.info.wid?.user || '',
          }
        : null;
      console.log('WhatsApp client is ready.');
      this.emitStatus();
    });

    client.on('auth_failure', (msg) => {
      this.status = 'auth_failure';
      this.lastError = msg || 'Authentication failed';
      this.emitStatus();
    });

    client.on('disconnected', (reason) => {
      this.status = 'disconnected';
      this.lastError = reason ? String(reason) : 'Disconnected';
      this.account = null;
      this.emitStatus();
    });

    client.on('message', async (message) => {
      if (message.body && message.body.trim().toLowerCase() === '!ping') {
        const sent = await message.reply('pong');
        this.trackBotMessageId(sent?.id?._serialized);
        return;
      }
      this.handleIncomingMessage(message).catch((err) => {
        console.error('AI incoming message error:', err);
      });
    });

    client.on('message_create', (message) => {
      this.handleMessageCreate(message).catch((err) => {
        console.error('message_create handler error:', err);
      });
    });

    client.on('message_ack', (message, ack) => {
      this.handleMessageAck(message?.id?._serialized, ack);
    });

    this.client = client;
    client.initialize().catch((err) => {
      this.status = 'disconnected';
      this.lastError = err?.message || 'Failed to initialize WhatsApp client';
      this.emitStatus();
    });
  }

  emitStatus() {
    this.emit('status', this.getStatusSnapshot());
  }

  emitCampaignUpdate(campaign) {
    this.emit('campaign', {
      summary: summarizeCampaign(campaign),
      campaignId: campaign.id,
    });
  }

  getStatusSnapshot() {
    return {
      status: this.status,
      qrDataUrl: this.qrDataUrl,
      lastError: this.lastError,
      account: this.account,
      activeCampaignId: this.activeCampaignId,
    };
  }

  /** Update recipient delivery/read tracking when WhatsApp emits message_ack. */
  handleMessageAck(messageId, ack) {
    if (!messageId) return;

    for (const campaign of this.campaigns) {
      const recipient = campaign.recipients.find((r) => r.messageId === messageId);
      if (!recipient) continue;

      const now = new Date().toISOString();
      let changed = false;

      if (ack > (recipient.ack || 0)) {
        recipient.ack = ack;
        changed = true;
      }

      if (ack === -1 && recipient.status !== 'failed') {
        recipient.status = 'failed';
        recipient.error = recipient.error || 'Delivery failed';
        recipient.updatedAt = now;
        changed = true;
      } else if (ack === 1 && (recipient.status === 'pending' || recipient.status === 'sending')) {
        recipient.status = 'sent';
        recipient.sentAt = recipient.sentAt || now;
        recipient.updatedAt = now;
        changed = true;
      } else if (ack === 2 && recipient.status !== 'read') {
        recipient.status = 'delivered';
        recipient.sentAt = recipient.sentAt || now;
        recipient.deliveredAt = recipient.deliveredAt || now;
        recipient.updatedAt = now;
        changed = true;
      } else if (ack >= 3) {
        recipient.status = 'read';
        recipient.sentAt = recipient.sentAt || now;
        recipient.deliveredAt = recipient.deliveredAt || now;
        recipient.readAt = recipient.readAt || now;
        recipient.updatedAt = now;
        changed = true;
      }

      if (changed) {
        saveCampaigns(this.campaigns);
        this.emitCampaignUpdate(campaign);
      }
      return;
    }
  }

  listCampaignSummaries() {
    return this.campaigns
      .slice()
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map(summarizeCampaign);
  }

  getCampaign(id) {
    return this.campaigns.find((c) => c.id === id) || null;
  }

  addCampaign(campaign) {
    this.campaigns.push(campaign);
    saveCampaigns(this.campaigns);
    this.emitCampaignUpdate(campaign);
    return campaign;
  }

  deleteCampaign(id) {
    if (this.activeCampaignId === id) {
      throw new Error('Cannot delete a campaign while it is running. Pause or stop it first.');
    }
    const idx = this.campaigns.findIndex((c) => c.id === id);
    if (idx === -1) return false;
    this.campaigns.splice(idx, 1);
    saveCampaigns(this.campaigns);
    this.emit('campaignDeleted', { campaignId: id });
    return true;
  }

  /** Sleep for `ms` milliseconds, cancellable immediately on pause/stop. */
  cancellableSleep(ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.sleepCancel = null;
        resolve();
      }, ms);
      this.sleepCancel = () => {
        clearTimeout(timer);
        this.sleepCancel = null;
        resolve();
      };
    });
  }

  async startCampaign(id) {
    if (this.status !== 'ready') {
      throw new Error('WhatsApp is not connected. Scan the QR code first.');
    }
    if (this.activeCampaignId && this.activeCampaignId !== id) {
      throw new Error('Another campaign is currently running.');
    }
    const campaign = this.getCampaign(id);
    if (!campaign) {
      throw new Error('Campaign not found.');
    }
    if (this.activeCampaignId === id) {
      return campaign;
    }

    const hasPending = campaign.recipients.some((r) => r.status === 'pending');
    if (!hasPending) {
      throw new Error('No pending recipients left in this campaign.');
    }

    campaign.status = 'running';
    campaign.startedAt = campaign.startedAt || new Date().toISOString();
    campaign.completedAt = null;
    saveCampaigns(this.campaigns);

    this.activeCampaignId = id;
    this.runSignal = null;
    this.emitStatus();
    this.emitCampaignUpdate(campaign);

    // Run queue asynchronously so the HTTP request returns immediately.
    this.processCampaign(campaign).catch((err) => {
      console.error('Campaign runner error:', err);
    });

    return campaign;
  }

  pauseCampaign(id) {
    const campaign = this.getCampaign(id);
    if (!campaign) throw new Error('Campaign not found.');
    if (this.activeCampaignId !== id) {
      throw new Error('Campaign is not currently running.');
    }
    this.runSignal = 'pause';
    if (this.sleepCancel) this.sleepCancel();
    return campaign;
  }

  stopCampaign(id) {
    const campaign = this.getCampaign(id);
    if (!campaign) throw new Error('Campaign not found.');

    if (this.activeCampaignId === id) {
      this.runSignal = 'stop';
      if (this.sleepCancel) this.sleepCancel();
    } else if (campaign.status === 'draft' || campaign.status === 'paused') {
      const now = new Date().toISOString();
      for (const r of campaign.recipients) {
        if (r.status === 'pending') {
          r.status = 'skipped';
          r.updatedAt = now;
        }
      }
      campaign.status = 'stopped';
      campaign.completedAt = now;
      saveCampaigns(this.campaigns);
      this.emitCampaignUpdate(campaign);
    }
    return campaign;
  }

  async processCampaign(campaign) {
    try {
      const minSec = Math.max(1, Number(campaign.minDelaySec) || 4);
      const maxSec = Math.max(minSec, Number(campaign.maxDelaySec) || minSec);

      for (let i = 0; i < campaign.recipients.length; i += 1) {
        if (this.runSignal || this.status !== 'ready') {
          break;
        }

        const recipient = campaign.recipients[i];
        if (recipient.status !== 'pending') {
          continue;
        }

        recipient.status = 'sending';
        recipient.updatedAt = new Date().toISOString();
        saveCampaigns(this.campaigns);
        this.emitCampaignUpdate(campaign);

        try {
          const numberId = await this.client.getNumberId(recipient.phone);
          if (!numberId) {
            recipient.status = 'failed';
            recipient.error = 'Not registered on WhatsApp';
            recipient.updatedAt = new Date().toISOString();
          } else {
            const text = renderTemplate(campaign.template, recipient);
            let sentMsg;

            if (campaign.media && campaign.media.path && fs.existsSync(campaign.media.path)) {
              const media = MessageMedia.fromFilePath(campaign.media.path);
              sentMsg = await this.sendViaBot(numberId._serialized, media, {
                caption: text,
              });
            } else {
              sentMsg = await this.sendViaBot(numberId._serialized, text);
            }

            const now = new Date().toISOString();
            recipient.messageId = sentMsg?.id?._serialized || null;
            recipient.ack = Math.max(1, sentMsg?.ack || 1);
            recipient.status = recipient.ack >= 3 ? 'read' : recipient.ack === 2 ? 'delivered' : 'sent';
            recipient.sentAt = now;
            if (recipient.ack >= 2) recipient.deliveredAt = now;
            if (recipient.ack >= 3) recipient.readAt = now;
            recipient.error = null;
            recipient.updatedAt = now;
          }
        } catch (err) {
          recipient.status = 'failed';
          recipient.error = err?.message || 'Failed to send message';
          recipient.updatedAt = new Date().toISOString();
        }

        saveCampaigns(this.campaigns);
        this.emitCampaignUpdate(campaign);

        const morePending = campaign.recipients.slice(i + 1).some((r) => r.status === 'pending');
        if (morePending && !this.runSignal && this.status === 'ready') {
          const delaySec = minSec + Math.random() * (maxSec - minSec);
          await this.cancellableSleep(Math.round(delaySec * 1000));
        }
      }

      const now = new Date().toISOString();
      if (this.runSignal === 'stop') {
        for (const r of campaign.recipients) {
          if (r.status === 'pending') {
            r.status = 'skipped';
            r.updatedAt = now;
          }
        }
        campaign.status = 'stopped';
        campaign.completedAt = now;
      } else if (this.runSignal === 'pause' || this.status !== 'ready') {
        campaign.status = 'paused';
      } else {
        campaign.status = 'completed';
        campaign.completedAt = now;
      }

      saveCampaigns(this.campaigns);
      this.emitCampaignUpdate(campaign);
    } finally {
      this.activeCampaignId = null;
      this.runSignal = null;
      this.sleepCancel = null;
      this.emitStatus();
    }
  }

  async restartClient() {
    if (this.activeCampaignId) {
      this.runSignal = 'pause';
      if (this.sleepCancel) this.sleepCancel();
    }
    try {
      if (this.client) {
        await this.client.destroy();
      }
    } catch {
      // Ignore destroy errors during restart
    }
    this.initClient();
  }

  async logoutClient() {
    if (this.activeCampaignId) {
      this.runSignal = 'pause';
      if (this.sleepCancel) this.sleepCancel();
    }
    try {
      if (this.client) {
        await this.client.logout();
      }
    } catch {
      // Ignore logout errors if already disconnected
    }
    try {
      if (this.client) {
        await this.client.destroy();
      }
    } catch {
      // Ignore destroy errors
    }
    if (fs.existsSync(AUTH_DIR)) {
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    }
    this.initClient();
  }

  /** Send a single test message without creating or modifying a campaign. */
  async sendTestMessage({
    phone,
    defaultCountryCode = '',
    template = '',
    photoFile = null,
    sampleVariables = {},
  }) {
    if (this.status !== 'ready') {
      throw new Error('WhatsApp is not connected. Scan the QR code first.');
    }

    const cleanTemplate = String(template || '').trim();
    if (!cleanTemplate && !photoFile) {
      throw new Error('Add a message or an image before sending a test.');
    }

    const normalizedPhone = normalizePhone(phone, defaultCountryCode);
    if (!normalizedPhone) {
      throw new Error('Enter a valid test phone number (include country code or set Default Country Code).');
    }

    const numberId = await this.client.getNumberId(normalizedPhone);
    if (!numberId) {
      throw new Error('This phone number is not registered on WhatsApp.');
    }

    const vars = sampleVariables && typeof sampleVariables === 'object' ? sampleVariables : {};
    const text = renderTemplate(cleanTemplate, {
      phone: vars.phone || normalizedPhone,
      name: vars.name || '',
      variables: vars,
    });

    let sentMsg;
    if (photoFile) {
      if (!photoFile.mimetype || !photoFile.mimetype.startsWith('image/')) {
        throw new Error('Uploaded photo must be an image file (JPG, PNG, WebP, GIF).');
      }
      const media = new MessageMedia(
        photoFile.mimetype,
        photoFile.buffer.toString('base64'),
        photoFile.originalname || 'test-image'
      );
      sentMsg = await this.sendViaBot(numberId._serialized, media, {
        caption: text,
      });
    } else {
      sentMsg = await this.sendViaBot(numberId._serialized, text);
    }

    return {
      ok: true,
      phone: normalizedPhone,
      messageId: sentMsg?.id?._serialized || null,
    };
  }

  trackBotMessageId(messageId) {
    if (!messageId) return;
    this.botSentMessageIds.add(messageId);
    if (this.botSentMessageIds.size > 2000) {
      const oldest = this.botSentMessageIds.values().next().value;
      if (oldest) this.botSentMessageIds.delete(oldest);
    }
  }

  /** Send a message on behalf of the app/bot while guarding against premature message_create events. */
  async sendViaBot(chatId, content, options = {}) {
    const text = (typeof content === 'string' ? content : options?.caption || '').trim();
    const digits = String(chatId || '').replace(/@.+$/, '').replace(/\D/g, '');
    const now = Date.now();
    this.recentBotSends = this.recentBotSends.filter((entry) => entry.expiresAt > now);
    const pendingEntry = {
      chatId,
      digits,
      text,
      expiresAt: now + 20000,
    };
    this.recentBotSends.push(pendingEntry);

    try {
      const sentMsg = await this.client.sendMessage(chatId, content, options);
      this.trackBotMessageId(sentMsg?.id?._serialized);
      return sentMsg;
    } catch (err) {
      const idx = this.recentBotSends.indexOf(pendingEntry);
      if (idx !== -1) this.recentBotSends.splice(idx, 1);
      throw err;
    }
  }

  consumePendingBotSend(rawChatId, identity, text) {
    const now = Date.now();
    this.recentBotSends = this.recentBotSends.filter((entry) => entry.expiresAt > now);
    const cleanText = String(text || '').trim();
    const idx = this.recentBotSends.findIndex((entry) => {
      if (entry.text !== cleanText) return false;
      if (entry.chatId === rawChatId) return true;
      if (identity?.lid && entry.chatId === identity.lid) return true;
      if (identity?.pn && entry.chatId === identity.pn) return true;
      if (entry.digits && (entry.digits === identity?.phone || entry.digits === identity?.fallbackDigits)) {
        return true;
      }
      return false;
    });
    if (idx === -1) return false;
    this.recentBotSends.splice(idx, 1);
    return true;
  }

  isWhitelistedPhone(phone, whitelistText) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (!digits) return false;
    const digitsNoZero = digits.replace(/^0+/, '');
    const entries = String(whitelistText || '')
      .split(/[\n,;]+/)
      .map((s) => s.replace(/\D/g, ''))
      .filter(Boolean);
    return entries.some((entry) => {
      const entryNoZero = entry.replace(/^0+/, '');
      return (
        digits === entry ||
        digits.endsWith(entry) ||
        entry.endsWith(digits) ||
        (digitsNoZero && entryNoZero && (digitsNoZero.endsWith(entryNoZero) || entryNoZero.endsWith(digitsNoZero)))
      );
    });
  }

  /** Resolve real phone number & display name even when WhatsApp uses @lid privacy IDs. */
  async resolveChatIdentity(rawChatId, message = null) {
    const fallbackDigits = String(rawChatId || '').replace(/@.+$/, '');
    let studentName = '';
    let resolvedPhone = '';
    let lid = rawChatId?.endsWith('@lid') ? rawChatId : '';
    let pn = rawChatId?.endsWith('@c.us') ? rawChatId : '';

    if (message) {
      try {
        const contact = await message.getContact();
        studentName = contact?.pushname || contact?.name || '';
        const contactDigits = String(contact?.number || '').replace(/\D/g, '');
        if (contactDigits && (!lid || contactDigits !== fallbackDigits)) {
          resolvedPhone = contactDigits;
        }
      } catch {
        // Ignore contact lookup errors
      }
    }

    if ((!resolvedPhone || rawChatId?.endsWith('@lid')) && this.client?.getContactLidAndPhone) {
      try {
        const mapping = await this.client.getContactLidAndPhone([rawChatId]);
        const first = Array.isArray(mapping) ? mapping[0] : null;
        if (first?.lid) lid = first.lid;
        if (first?.pn) {
          pn = first.pn;
          const pnDigits = String(first.pn).replace(/@.+$/, '').replace(/\D/g, '');
          if (pnDigits) resolvedPhone = pnDigits;
        }
      } catch {
        // Ignore LID/PN lookup errors
      }
    }

    return {
      chatId: rawChatId,
      lid,
      pn,
      phone: resolvedPhone || fallbackDigits,
      fallbackDigits,
      name: studentName,
    };
  }

  findRecentCampaignContext(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (!digits) return '';
    const sorted = this.campaigns
      .slice()
      .sort((a, b) => new Date(b.startedAt || b.createdAt) - new Date(a.startedAt || a.createdAt));

    for (const c of sorted) {
      const hit = (c.recipients || []).find((r) => {
        const rDigits = String(r.phone || '').replace(/\D/g, '');
        return (
          rDigits &&
          (rDigits === digits || rDigits.endsWith(digits) || digits.endsWith(rDigits)) &&
          (r.status === 'sent' || r.status === 'delivered' || r.status === 'read')
        );
      });
      if (hit) {
        const snippet = String(c.template || '').trim().slice(0, 220);
        return snippet
          ? `Sent campaign "${c.name}": "${snippet}"`
          : `Sent campaign "${c.name}"`;
      }
    }
    return '';
  }

  /** Detect manual replies sent by human staff from phone/WhatsApp Web and pause AI for that chat. */
  async handleMessageCreate(message) {
    if (!message || !message.fromMe) return;
    const msgId = message?.id?._serialized;
    if (msgId && this.botSentMessageIds.has(msgId)) return;

    const rawChatId = message.to || message.from;
    if (!rawChatId || rawChatId === 'status@broadcast' || rawChatId.endsWith('@g.us')) return;

    const text = String(message.body || '').trim();
    if (!text) return;

    const config = getAiConfig();
    const identity = await this.resolveChatIdentity(rawChatId, null);
    if (this.consumePendingBotSend(rawChatId, identity, text)) {
      return;
    }
    let targetChatId = rawChatId;
    let existing = getConversation(rawChatId);
    if (!existing && identity.lid && getConversation(identity.lid)) {
      targetChatId = identity.lid;
      existing = getConversation(identity.lid);
    } else if (!existing && identity.pn && getConversation(identity.pn)) {
      targetChatId = identity.pn;
      existing = getConversation(identity.pn);
    }

    // Only record & auto-pause if AI is enabled or conversation already exists in AI inbox
    if (!config.enabled && !existing) return;

    const pauseMs = Math.max(0, Number(config.humanPauseHours) || 0) * 3600 * 1000;
    const pausedUntil = pauseMs > 0 ? new Date(Date.now() + pauseMs).toISOString() : null;

    const updated = upsertConversation(targetChatId, (cur) => ({
      ...cur,
      phone: identity.phone || cur.phone,
      aiPausedUntil: pausedUntil || cur.aiPausedUntil,
      needsHuman: false,
      needsHumanReason: '',
      lastMessageAt: new Date().toISOString(),
      messages: [
        ...(cur.messages || []),
        {
          role: 'assistant',
          text,
          timestamp: new Date().toISOString(),
          source: 'manual',
        },
      ],
    }));

    console.log(`[AI] Manual reply detected for ${targetChatId} — AI paused.`);
    this.emit('aiConversation', { conversation: updated });
  }

  /** Buffer and debounce incoming WhatsApp messages before generating an AI reply. */
  async handleIncomingMessage(message) {
    if (!message || message.fromMe || message.isStatus) return;
    const chatId = message.from;
    if (!chatId || chatId === 'status@broadcast') return;

    const config = getAiConfig();
    if (!config.enabled) return;
    if (!resolveApiKey(config)) {
      console.warn('[AI] Auto-reply is ON but no API key is configured.');
      return;
    }
    if (config.ignoreGroups && chatId.endsWith('@g.us')) return;

    let text = String(message.body || '').trim();
    if (!text && message.hasMedia) {
      text = '[Student sent an image or attachment without caption]';
    }
    if (!text) return;

    const identity = await this.resolveChatIdentity(chatId, message);
    const phone = identity.phone;
    const studentName = identity.name;

    console.log(`[AI] Incoming from ${chatId} (phone: ${phone || 'unknown'}): "${text.slice(0, 60)}"`);

    if (config.whitelistOnly) {
      const allowed =
        this.isWhitelistedPhone(phone, config.whitelistNumbers) ||
        this.isWhitelistedPhone(identity.fallbackDigits, config.whitelistNumbers);
      if (!allowed) {
        console.log(`[AI] Skipped ${chatId} (${phone}): not in Safe Test Mode whitelist.`);
        return;
      }
    }

    const campaignContext = this.findRecentCampaignContext(phone);

    // Record user message immediately so Live Inbox shows it right away
    const convo = upsertConversation(chatId, (cur) => ({
      ...cur,
      phone,
      name: studentName || cur.name || '',
      campaignContext: cur.campaignContext || campaignContext,
      lastMessageAt: new Date().toISOString(),
      messages: [
        ...(cur.messages || []),
        {
          role: 'user',
          text,
          timestamp: new Date().toISOString(),
          source: 'whatsapp',
        },
      ],
    }));
    this.emit('aiConversation', { conversation: convo });

    if (isChatPaused(convo)) {
      console.log(`[AI] Skipped auto-reply for ${chatId} (${phone}): chat is paused.`);
      return;
    }

    const existingPending = this.pendingIncoming.get(chatId);
    if (existingPending?.timer) {
      clearTimeout(existingPending.timer);
    }

    const debounceMs = Math.max(1000, (Number(config.debounceSec) || 4) * 1000);
    console.log(`[AI] Queued auto-reply for ${chatId} (${phone}) in ${debounceMs / 1000}s...`);
    const entry = {
      phone,
      name: studentName || convo.name || '',
      timer: setTimeout(() => {
        this.pendingIncoming.delete(chatId);
        this.processDebouncedAiReply(chatId).catch((err) => {
          console.error(`[AI] Reply failed for ${chatId}:`, err);
        });
      }, debounceMs),
    };
    this.pendingIncoming.set(chatId, entry);
  }

  async processDebouncedAiReply(chatId) {
    if (this.status !== 'ready' || !this.client) return;
    if (this.processingChats.has(chatId)) return;

    const config = getAiConfig();
    if (!config.enabled || !resolveApiKey(config)) return;

    const convo = getConversation(chatId);
    if (!convo || isChatPaused(convo)) return;
    if (!convo.messages || convo.messages.length === 0) return;

    this.processingChats.add(chatId);
    try {
      let chat = null;
      if (config.sendTyping) {
        try {
          chat = await this.client.getChatById(chatId);
          await chat.sendStateTyping();
        } catch {
          // Ignore typing indicator errors
        }
      }

      const result = await generateAmbassadorReply({
        historyMessages: convo.messages,
        campaignContext: convo.campaignContext || '',
        studentName: convo.name || '',
      });

      const sentMsg = await this.sendViaBot(chatId, result.replyText);
      const viaLabel = `${result.providerName || result.provider}/${result.model}${result.failoverUsed ? ' (failover)' : ''}`;
      console.log(`[AI] Replied to ${chatId} (${convo.phone}) [stage=${result.meta.stage}] via ${viaLabel}`);

      // Send course flyer/brochure PDF or image if requested by the AI and available
      if (result.meta.brochureCourseId) {
        const course = getCourse(result.meta.brochureCourseId);
        if (course?.brochure?.path && fs.existsSync(course.brochure.path)) {
          try {
            const media = MessageMedia.fromFilePath(course.brochure.path);
            await this.sendViaBot(chatId, media, {
              caption: `${course.title} — Official Brochure`,
            });
          } catch (mediaErr) {
            console.error('Failed to send course brochure:', mediaErr);
          }
        }
      }

      const updated = upsertConversation(chatId, (cur) => ({
        ...cur,
        interestedCourse: result.meta.course || cur.interestedCourse || '',
        summary: result.meta.summary || cur.summary || '',
        leadStage: result.meta.stage || cur.leadStage,
        needsHuman: Boolean(result.meta.needsHuman),
        needsHumanReason: result.meta.reason || '',
        lastAiReplyAt: new Date().toISOString(),
        lastMessageAt: new Date().toISOString(),
        messages: [
          ...(cur.messages || []),
          {
            role: 'assistant',
            text: result.replyText,
            timestamp: new Date().toISOString(),
            source: 'ai',
          },
        ],
      }));

      this.emit('aiConversation', { conversation: updated });

      if (chat) {
        try {
          await chat.clearState();
        } catch {
          // Ignore clearState errors
        }
      }
    } finally {
      this.processingChats.delete(chatId);
    }
  }

  /** Send a manual human staff reply from the dashboard inbox and pause AI for this chat. */
  async sendManualChatReply(chatId, text) {
    if (this.status !== 'ready' || !this.client) {
      throw new Error('WhatsApp is not connected. Scan the QR code first.');
    }
    const cleanText = String(text || '').trim();
    if (!cleanText) {
      throw new Error('Reply message cannot be empty.');
    }

    await this.sendViaBot(chatId, cleanText);

    const config = getAiConfig();
    const pauseMs = Math.max(0, Number(config.humanPauseHours) || 12) * 3600 * 1000;
    const pausedUntil = pauseMs > 0 ? new Date(Date.now() + pauseMs).toISOString() : null;

    const updated = upsertConversation(chatId, (cur) => ({
      ...cur,
      aiPausedUntil: pausedUntil || cur.aiPausedUntil,
      needsHuman: false,
      needsHumanReason: '',
      lastMessageAt: new Date().toISOString(),
      messages: [
        ...(cur.messages || []),
        {
          role: 'assistant',
          text: cleanText,
          timestamp: new Date().toISOString(),
          source: 'manual',
        },
      ],
    }));

    this.emit('aiConversation', { conversation: updated });
    return updated;
  }

  pauseChatAi(chatId) {
    const updated = upsertConversation(chatId, (cur) => ({
      ...cur,
      aiPaused: true,
    }));
    this.emit('aiConversation', { conversation: updated });
    return updated;
  }

  resumeChatAi(chatId) {
    const updated = upsertConversation(chatId, (cur) => ({
      ...cur,
      aiPaused: false,
      aiPausedUntil: null,
      needsHuman: false,
      needsHumanReason: '',
    }));
    this.emit('aiConversation', { conversation: updated });
    return updated;
  }

  resolveChatNeedsHuman(chatId) {
    const updated = upsertConversation(chatId, (cur) => ({
      ...cur,
      needsHuman: false,
      needsHumanReason: '',
      leadStage: cur.leadStage === 'needs_human' ? 'interested' : cur.leadStage,
    }));
    this.emit('aiConversation', { conversation: updated });
    return updated;
  }
}

module.exports = { WhatsAppService };
