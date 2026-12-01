const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseRecipientsInput } = require('./campaignStore');

const DATA_DIR = path.join(__dirname, '..', 'data');
const TEMPLATES_FILE = path.join(DATA_DIR, 'templates.json');
const CONTACT_LISTS_FILE = path.join(DATA_DIR, 'contact-lists.json');

/** Ensure data directory exists before reading or writing. */
function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

/** Read a JSON array file safely, returning an empty array on missing/invalid files. */
function readJsonArray(filePath) {
  ensureDataDir();
  if (!fs.existsSync(filePath)) {
    return [];
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Persist a JSON array atomically via temporary file rename. */
function writeJsonAtomic(filePath, items) {
  ensureDataDir();
  const tmpFile = `${filePath}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(items, null, 2), 'utf8');
  fs.renameSync(tmpFile, filePath);
}

/** Extract unique `{{variable}}` names referenced in a message template. */
function extractTemplateVariables(content) {
  const seen = new Set();
  const variables = [];
  const regex = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  let match;
  while ((match = regex.exec(String(content || ''))) !== null) {
    const key = match[1];
    const lower = key.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      variables.push(key);
    }
  }
  return variables;
}

function listTemplates() {
  return readJsonArray(TEMPLATES_FILE).sort(
    (a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt)
  );
}

function getTemplate(id) {
  return readJsonArray(TEMPLATES_FILE).find((item) => item.id === id) || null;
}

function createTemplate({ name, content }) {
  const cleanName = String(name || '').trim();
  const cleanContent = String(content || '').trim();
  if (!cleanName) {
    throw new Error('Template name is required.');
  }
  if (!cleanContent) {
    throw new Error('Template message content is required.');
  }

  const now = new Date().toISOString();
  const templates = readJsonArray(TEMPLATES_FILE);
  const template = {
    id: crypto.randomUUID(),
    name: cleanName,
    content: cleanContent,
    variables: extractTemplateVariables(cleanContent),
    createdAt: now,
    updatedAt: now,
  };
  templates.push(template);
  writeJsonAtomic(TEMPLATES_FILE, templates);
  return template;
}

function updateTemplate(id, { name, content }) {
  const cleanName = String(name || '').trim();
  const cleanContent = String(content || '').trim();
  if (!cleanName) {
    throw new Error('Template name is required.');
  }
  if (!cleanContent) {
    throw new Error('Template message content is required.');
  }

  const templates = readJsonArray(TEMPLATES_FILE);
  const index = templates.findIndex((item) => item.id === id);
  if (index === -1) {
    return null;
  }

  const updated = {
    ...templates[index],
    name: cleanName,
    content: cleanContent,
    variables: extractTemplateVariables(cleanContent),
    updatedAt: new Date().toISOString(),
  };
  templates[index] = updated;
  writeJsonAtomic(TEMPLATES_FILE, templates);
  return updated;
}

function deleteTemplate(id) {
  const templates = readJsonArray(TEMPLATES_FILE);
  const index = templates.findIndex((item) => item.id === id);
  if (index === -1) {
    return false;
  }
  templates.splice(index, 1);
  writeJsonAtomic(TEMPLATES_FILE, templates);
  return true;
}

/** Parse raw CSV/text into clean contact objects and collect custom variable names. */
function parseContactsForList({ rawText = '', defaultCountryCode = '' }) {
  const parsed = parseRecipientsInput({ rawText, defaultCountryCode });
  const fieldSet = new Set();
  const contacts = parsed.recipients.map((r) => {
    const variables = r.variables && typeof r.variables === 'object' ? { ...r.variables } : {};
    Object.keys(variables).forEach((key) => fieldSet.add(key));
    return {
      phone: r.phone,
      name: r.name || '',
      variables,
    };
  });

  return {
    contacts,
    fields: Array.from(fieldSet),
    invalidCount: parsed.invalidCount,
    duplicateCount: parsed.duplicateCount,
  };
}

/** Return a lightweight summary for a saved contact list. */
function summarizeContactList(list) {
  const contacts = Array.isArray(list.contacts) ? list.contacts : [];
  return {
    id: list.id,
    name: list.name,
    defaultCountryCode: list.defaultCountryCode || '',
    count: contacts.length,
    fields: Array.isArray(list.fields) ? list.fields : [],
    sample: contacts.slice(0, 5),
    createdAt: list.createdAt,
    updatedAt: list.updatedAt,
  };
}

function listContactLists() {
  return readJsonArray(CONTACT_LISTS_FILE)
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))
    .map(summarizeContactList);
}

function getContactList(id) {
  return readJsonArray(CONTACT_LISTS_FILE).find((item) => item.id === id) || null;
}

function createContactList({ name, rawText = '', defaultCountryCode = '' }) {
  const cleanName = String(name || '').trim();
  if (!cleanName) {
    throw new Error('Contact list name is required.');
  }

  const cleanCc = String(defaultCountryCode || '').trim();
  const parsed = parseContactsForList({ rawText, defaultCountryCode: cleanCc });
  if (parsed.contacts.length === 0) {
    throw new Error('No valid phone numbers found. Include country code or set a Default Country Code.');
  }

  const now = new Date().toISOString();
  const lists = readJsonArray(CONTACT_LISTS_FILE);
  const contactList = {
    id: crypto.randomUUID(),
    name: cleanName,
    defaultCountryCode: cleanCc,
    fields: parsed.fields,
    contacts: parsed.contacts,
    createdAt: now,
    updatedAt: now,
  };
  lists.push(contactList);
  writeJsonAtomic(CONTACT_LISTS_FILE, lists);

  return {
    contactList: summarizeContactList(contactList),
    importSummary: {
      valid: parsed.contacts.length,
      invalid: parsed.invalidCount,
      duplicates: parsed.duplicateCount,
    },
  };
}

function updateContactList(id, { name, rawText, defaultCountryCode }) {
  const cleanName = String(name || '').trim();
  if (!cleanName) {
    throw new Error('Contact list name is required.');
  }

  const lists = readJsonArray(CONTACT_LISTS_FILE);
  const index = lists.findIndex((item) => item.id === id);
  if (index === -1) {
    return null;
  }

  const existing = lists[index];
  const cleanCc = defaultCountryCode !== undefined ? String(defaultCountryCode || '').trim() : existing.defaultCountryCode || '';
  const hasNewContacts = String(rawText || '').trim().length > 0;

  let contacts = existing.contacts || [];
  let fields = existing.fields || [];
  let importSummary = { valid: contacts.length, invalid: 0, duplicates: 0 };

  if (hasNewContacts) {
    const parsed = parseContactsForList({ rawText, defaultCountryCode: cleanCc });
    if (parsed.contacts.length === 0) {
      throw new Error('No valid phone numbers found. Include country code or set a Default Country Code.');
    }
    contacts = parsed.contacts;
    fields = parsed.fields;
    importSummary = {
      valid: parsed.contacts.length,
      invalid: parsed.invalidCount,
      duplicates: parsed.duplicateCount,
    };
  }

  const updated = {
    ...existing,
    name: cleanName,
    defaultCountryCode: cleanCc,
    fields,
    contacts,
    updatedAt: new Date().toISOString(),
  };
  lists[index] = updated;
  writeJsonAtomic(CONTACT_LISTS_FILE, lists);

  return {
    contactList: summarizeContactList(updated),
    importSummary,
  };
}

function deleteContactList(id) {
  const lists = readJsonArray(CONTACT_LISTS_FILE);
  const index = lists.findIndex((item) => item.id === id);
  if (index === -1) {
    return false;
  }
  lists.splice(index, 1);
  writeJsonAtomic(CONTACT_LISTS_FILE, lists);
  return true;
}

/** Serialize a saved contact list into CSV text (`phone,name,...`). */
function contactListToCsv(list) {
  const contacts = Array.isArray(list?.contacts) ? list.contacts : [];
  const extraFields = new Set(['name']);
  for (const c of contacts) {
    Object.keys(c.variables || {}).forEach((key) => extraFields.add(key));
  }
  const headers = ['phone', ...Array.from(extraFields)];

  const escapeCsv = (val) => {
    const str = String(val ?? '');
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = [headers];
  for (const c of contacts) {
    rows.push(
      headers.map((header) => {
        if (header === 'phone') return c.phone || '';
        if (header === 'name') return c.name || c.variables?.name || '';
        return c.variables?.[header] ?? '';
      })
    );
  }

  return rows.map((row) => row.map(escapeCsv).join(',')).join('\r\n');
}

module.exports = {
  readJsonArray,
  writeJsonAtomic,
  extractTemplateVariables,
  listTemplates,
  getTemplate,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  summarizeContactList,
  listContactLists,
  getContactList,
  createContactList,
  updateContactList,
  deleteContactList,
  contactListToCsv,
};
