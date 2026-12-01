const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const TEMPLATES_FILE = path.join(DATA_DIR, 'templates.json');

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

module.exports = {
  readJsonArray,
  writeJsonAtomic,
  extractTemplateVariables,
  listTemplates,
  getTemplate,
  createTemplate,
  updateTemplate,
  deleteTemplate,
};
