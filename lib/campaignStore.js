const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const CAMPAIGNS_FILE = path.join(DATA_DIR, 'campaigns.json');

/** Ensure data directory exists before reading or writing. */
function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

/** Load all persisted campaigns from disk. */
function loadCampaigns() {
  ensureDataDir();
  if (!fs.existsSync(CAMPAIGNS_FILE)) {
    return [];
  }
  try {
    const raw = fs.readFileSync(CAMPAIGNS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Persist campaigns array to disk atomically. */
function saveCampaigns(campaigns) {
  ensureDataDir();
  const tmpFile = `${CAMPAIGNS_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(campaigns, null, 2), 'utf8');
  fs.renameSync(tmpFile, CAMPAIGNS_FILE);
}

/**
 * Normalize a phone number to digits-only international format.
 * Strips spaces, dashes, parentheses, and leading `+` or `00`.
 * Prepends `defaultCountryCode` if the number starts with `0` or looks like a 10-digit local number.
 */
function normalizePhone(raw, defaultCountryCode = '') {
  if (!raw) return '';
  let trimmed = String(raw).trim();
  if (!trimmed) return '';

  const hadPlus = trimmed.startsWith('+');
  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';

  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  const cc = String(defaultCountryCode || '').replace(/\D/g, '');
  if (!hadPlus && cc) {
    if (digits.startsWith('0')) {
      digits = cc + digits.slice(1);
    } else if (digits.length === 10 && !digits.startsWith(cc)) {
      digits = cc + digits;
    }
  }

  if (digits.length < 7 || digits.length > 15) {
    return '';
  }
  return digits;
}

/** Parse a single CSV line respecting double-quoted values. */
function splitCsvLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

/**
 * Parse imported numbers from CSV text or pasted lines.
 * Returns `{ recipients, invalidCount, duplicateCount }`.
 */
function parseRecipientsInput({ rawText = '', defaultCountryCode = '' }) {
  const lines = String(rawText)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return { recipients: [], invalidCount: 0, duplicateCount: 0 };
  }

  const firstCells = splitCsvLine(lines[0]).map((c) => c.toLowerCase());
  const phoneHeaders = ['phone', 'number', 'mobile', 'whatsapp', 'tel', 'contact'];
  const headerPhoneIdx = firstCells.findIndex((c) => phoneHeaders.includes(c));
  const hasHeader = headerPhoneIdx !== -1 || firstCells.some((c) => c === 'name');

  const headers = hasHeader
    ? firstCells.map((h, idx) => h || `col${idx + 1}`)
    : ['phone', 'name'];
  const phoneColIdx = hasHeader ? (headerPhoneIdx !== -1 ? headerPhoneIdx : 0) : 0;
  const startRow = hasHeader ? 1 : 0;

  const seen = new Set();
  const recipients = [];
  let invalidCount = 0;
  let duplicateCount = 0;

  for (let i = startRow; i < lines.length; i += 1) {
    const cells = splitCsvLine(lines[i]);
    const rawPhone = cells[phoneColIdx] || '';
    const phone = normalizePhone(rawPhone, defaultCountryCode);

    if (!phone) {
      invalidCount += 1;
      continue;
    }

    if (seen.has(phone)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(phone);

    const variables = {};
    headers.forEach((header, idx) => {
      if (idx !== phoneColIdx && cells[idx] !== undefined) {
        variables[header] = cells[idx];
      }
    });

    recipients.push({
      id: crypto.randomUUID(),
      phone,
      rawPhone,
      name: variables.name || '',
      variables,
      status: 'pending',
      ack: 0,
      messageId: null,
      error: null,
      sentAt: null,
      deliveredAt: null,
      readAt: null,
      updatedAt: null,
    });
  }

  return { recipients, invalidCount, duplicateCount };
}

/** Render a message template using recipient fields (`{{name}}`, `{{phone}}`, etc.). */
function renderTemplate(template, recipient) {
  const vars = {
    phone: recipient.phone || '',
    name: recipient.name || '',
    ...(recipient.variables || {}),
  };

  return String(template || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    const lowerKey = key.toLowerCase();
    const matchedKey = Object.keys(vars).find((k) => k.toLowerCase() === lowerKey);
    return matchedKey !== undefined ? String(vars[matchedKey] ?? '') : '';
  });
}

/** Compute status counts for a campaign's recipients. */
function getCampaignStats(campaign) {
  const stats = {
    total: campaign.recipients.length,
    pending: 0,
    sending: 0,
    sent: 0,
    delivered: 0,
    read: 0,
    failed: 0,
    skipped: 0,
  };

  for (const r of campaign.recipients) {
    if (stats[r.status] !== undefined) {
      stats[r.status] += 1;
    }
  }

  stats.completed = stats.sent + stats.delivered + stats.read + stats.failed + stats.skipped;
  return stats;
}

/** Return a lightweight summary object for listing campaigns. */
function summarizeCampaign(campaign) {
  return {
    id: campaign.id,
    name: campaign.name,
    template: campaign.template,
    media: campaign.media,
    defaultCountryCode: campaign.defaultCountryCode,
    minDelaySec: campaign.minDelaySec,
    maxDelaySec: campaign.maxDelaySec,
    status: campaign.status,
    createdAt: campaign.createdAt,
    startedAt: campaign.startedAt,
    completedAt: campaign.completedAt,
    stats: getCampaignStats(campaign),
  };
}

/** Convert a campaign's recipient tracking records to CSV format. */
function exportCampaignCsv(campaign) {
  const escapeCsv = (val) => {
    const str = String(val ?? '');
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = [
    ['Phone', 'Name', 'Status', 'Sent At', 'Delivered At', 'Read At', 'Error'],
  ];

  for (const r of campaign.recipients) {
    rows.push([
      r.phone,
      r.name || '',
      r.status,
      r.sentAt || '',
      r.deliveredAt || '',
      r.readAt || '',
      r.error || '',
    ]);
  }

  return rows.map((row) => row.map(escapeCsv).join(',')).join('\r\n');
}

module.exports = {
  loadCampaigns,
  saveCampaigns,
  normalizePhone,
  parseRecipientsInput,
  renderTemplate,
  getCampaignStats,
  summarizeCampaign,
  exportCampaignCsv,
};
