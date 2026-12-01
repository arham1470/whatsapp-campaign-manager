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
        await message.reply('pong');
      }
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
              sentMsg = await this.client.sendMessage(numberId._serialized, media, {
                caption: text,
              });
            } else {
              sentMsg = await this.client.sendMessage(numberId._serialized, text);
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
      sentMsg = await this.client.sendMessage(numberId._serialized, media, {
        caption: text,
      });
    } else {
      sentMsg = await this.client.sendMessage(numberId._serialized, text);
    }

    return {
      ok: true,
      phone: normalizedPhone,
      messageId: sentMsg?.id?._serialized || null,
    };
  }
}

module.exports = { WhatsAppService };
