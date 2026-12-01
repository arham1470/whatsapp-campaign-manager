const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const AI_CONFIG_FILE = path.join(DATA_DIR, 'ai-config.json');
const COURSES_FILE = path.join(DATA_DIR, 'courses.json');
const CONVERSATIONS_FILE = path.join(DATA_DIR, 'ai-conversations.json');
const PROMPT_FILE = path.join(__dirname, '..', 'prompt', 'prompt.md');

const DEFAULT_CONFIG = {
  enabled: false,
  provider: 'gemini', // 'gemini' | 'openai' | 'openai_compatible'
  apiKey: '',
  model: 'gemini-2.5-flash',
  baseUrl: '',
  campusName: '',
  campusInfo: '',
  debounceSec: 4,
  humanPauseHours: 12,
  whitelistOnly: false,
  whitelistNumbers: '',
  ignoreGroups: true,
  sendTyping: true,
  maxHistoryMessages: 14,
  temperature: 0.4,
};

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readJsonSafe(filePath, fallback) {
  ensureDataDir();
  if (!fs.existsSync(filePath)) return fallback;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  ensureDataDir();
  const tmpFile = `${filePath}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpFile, filePath);
}

/** Resolve active API key from saved config or environment variables. */
function resolveApiKey(config) {
  if (config.apiKey && config.apiKey.trim()) return config.apiKey.trim();
  if (config.provider === 'gemini') {
    return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  }
  return (process.env.OPENAI_API_KEY || process.env.AI_API_KEY || '').trim();
}

function maskApiKey(key) {
  const clean = String(key || '').trim();
  if (!clean) return '';
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

function getAiConfig() {
  const saved = readJsonSafe(AI_CONFIG_FILE, {});
  return {
    ...DEFAULT_CONFIG,
    ...(saved && typeof saved === 'object' ? saved : {}),
  };
}

function getPublicAiConfig() {
  const cfg = getAiConfig();
  const resolvedKey = resolveApiKey(cfg);
  const { apiKey: _secret, ...safe } = cfg;
  return {
    ...safe,
    hasApiKey: Boolean(resolvedKey),
    apiKeySource: cfg.apiKey && cfg.apiKey.trim() ? 'saved' : resolvedKey ? 'env' : 'none',
    apiKeyMasked: maskApiKey(resolvedKey),
  };
}

function updateAiConfig(patch = {}) {
  const current = getAiConfig();
  const next = { ...current };

  if (patch.enabled !== undefined) next.enabled = Boolean(patch.enabled);
  if (patch.provider !== undefined) {
    const allowed = new Set(['gemini', 'openai', 'openai_compatible']);
    if (!allowed.has(patch.provider)) {
      throw new Error('Provider must be gemini, openai, or openai_compatible.');
    }
    next.provider = patch.provider;
  }
  if (patch.clearApiKey === true) {
    next.apiKey = '';
  } else if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
    next.apiKey = patch.apiKey.trim();
  }
  if (patch.model !== undefined) next.model = String(patch.model || '').trim() || DEFAULT_CONFIG.model;
  if (patch.baseUrl !== undefined) next.baseUrl = String(patch.baseUrl || '').trim();
  if (patch.campusName !== undefined) next.campusName = String(patch.campusName || '').trim();
  if (patch.campusInfo !== undefined) next.campusInfo = String(patch.campusInfo || '');
  if (patch.debounceSec !== undefined) {
    next.debounceSec = Math.min(20, Math.max(1, Number(patch.debounceSec) || 4));
  }
  if (patch.humanPauseHours !== undefined) {
    next.humanPauseHours = Math.min(168, Math.max(0, Number(patch.humanPauseHours) ?? 12));
  }
  if (patch.whitelistOnly !== undefined) next.whitelistOnly = Boolean(patch.whitelistOnly);
  if (patch.whitelistNumbers !== undefined) next.whitelistNumbers = String(patch.whitelistNumbers || '');
  if (patch.ignoreGroups !== undefined) next.ignoreGroups = Boolean(patch.ignoreGroups);
  if (patch.sendTyping !== undefined) next.sendTyping = Boolean(patch.sendTyping);
  if (patch.maxHistoryMessages !== undefined) {
    next.maxHistoryMessages = Math.min(40, Math.max(4, Number(patch.maxHistoryMessages) || 14));
  }
  if (patch.temperature !== undefined) {
    next.temperature = Math.min(1, Math.max(0, Number(patch.temperature) ?? 0.4));
  }

  writeJsonAtomic(AI_CONFIG_FILE, next);
  return getPublicAiConfig();
}

/** Read master prompt text from prompt/prompt.md. */
function readMasterPrompt() {
  if (!fs.existsSync(PROMPT_FILE)) return '';
  return fs.readFileSync(PROMPT_FILE, 'utf8');
}

function writeMasterPrompt(content) {
  const dir = path.dirname(PROMPT_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const text = String(content || '').trim();
  if (!text) throw new Error('Master prompt cannot be empty.');
  fs.writeFileSync(PROMPT_FILE, text, 'utf8');
  return text;
}

// --- Plain-text Course Knowledge Base ---
function listCourses() {
  const items = readJsonSafe(COURSES_FILE, []);
  return (Array.isArray(items) ? items : []).sort(
    (a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt)
  );
}

function getCourse(id) {
  return listCourses().find((c) => c.id === id) || null;
}

function normalizeCourseStatus(status) {
  const clean = String(status || 'open').trim().toLowerCase();
  if (clean === 'open' || clean === 'upcoming' || clean === 'closed') return clean;
  return 'open';
}

function createCourse({ title, status = 'open', details, brochure = null }) {
  const cleanTitle = String(title || '').trim();
  const cleanDetails = String(details || '').trim();
  if (!cleanTitle) throw new Error('Course title is required.');
  if (!cleanDetails) throw new Error('Course full details text is required.');

  const now = new Date().toISOString();
  const courses = readJsonSafe(COURSES_FILE, []);
  const course = {
    id: crypto.randomUUID(),
    title: cleanTitle,
    status: normalizeCourseStatus(status),
    details: cleanDetails,
    brochure: brochure || null,
    createdAt: now,
    updatedAt: now,
  };
  courses.push(course);
  writeJsonAtomic(COURSES_FILE, courses);
  return course;
}

function updateCourse(id, { title, status, details, brochure, removeBrochure = false }) {
  const courses = readJsonSafe(COURSES_FILE, []);
  const idx = courses.findIndex((c) => c.id === id);
  if (idx === -1) return null;

  const existing = courses[idx];
  const cleanTitle = title !== undefined ? String(title).trim() : existing.title;
  const cleanDetails = details !== undefined ? String(details).trim() : existing.details;
  if (!cleanTitle) throw new Error('Course title is required.');
  if (!cleanDetails) throw new Error('Course full details text is required.');

  let nextBrochure = existing.brochure || null;
  if (removeBrochure) {
    nextBrochure = null;
  } else if (brochure) {
    nextBrochure = brochure;
  }

  const updated = {
    ...existing,
    title: cleanTitle,
    status: status !== undefined ? normalizeCourseStatus(status) : existing.status,
    details: cleanDetails,
    brochure: nextBrochure,
    updatedAt: new Date().toISOString(),
  };
  courses[idx] = updated;
  writeJsonAtomic(COURSES_FILE, courses);
  return updated;
}

function deleteCourse(id) {
  const courses = readJsonSafe(COURSES_FILE, []);
  const idx = courses.findIndex((c) => c.id === id);
  if (idx === -1) return false;
  courses.splice(idx, 1);
  writeJsonAtomic(COURSES_FILE, courses);
  return true;
}

// --- Per-contact AI Conversations & Lead Tracking ---
function readConversationsMap() {
  const raw = readJsonSafe(CONVERSATIONS_FILE, {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

function writeConversationsMap(map) {
  writeJsonAtomic(CONVERSATIONS_FILE, map);
}

function listConversations() {
  const map = readConversationsMap();
  return Object.values(map).sort(
    (a, b) => new Date(b.lastMessageAt || b.updatedAt || 0) - new Date(a.lastMessageAt || a.updatedAt || 0)
  );
}

function getConversation(chatId) {
  const map = readConversationsMap();
  return map[chatId] || null;
}

function upsertConversation(chatId, updater) {
  const map = readConversationsMap();
  const now = new Date().toISOString();
  const current = map[chatId] || {
    chatId,
    phone: String(chatId || '').replace(/@.+$/, ''),
    name: '',
    interestedCourse: '',
    summary: '',
    leadStage: 'new',
    needsHuman: false,
    needsHumanReason: '',
    aiPaused: false,
    aiPausedUntil: null,
    campaignContext: '',
    messages: [],
    lastMessageAt: now,
    lastAiReplyAt: null,
    updatedAt: now,
  };
  const next = typeof updater === 'function' ? updater(current) : { ...current, ...updater };
  next.updatedAt = now;
  if (Array.isArray(next.messages) && next.messages.length > 60) {
    next.messages = next.messages.slice(-60);
  }
  map[chatId] = next;
  writeConversationsMap(map);
  return next;
}

function deleteConversation(chatId) {
  const map = readConversationsMap();
  if (!map[chatId]) return false;
  delete map[chatId];
  writeConversationsMap(map);
  return true;
}

function isChatPaused(convo) {
  if (!convo) return false;
  if (convo.aiPaused) return true;
  if (convo.aiPausedUntil) {
    const until = new Date(convo.aiPausedUntil).getTime();
    if (!Number.isNaN(until) && until > Date.now()) return true;
  }
  return false;
}

function conversationsToCsv(conversations) {
  const escapeCsv = (value) => {
    const str = String(value ?? '');
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = [
    [
      'Phone',
      'Name',
      'Interested Course',
      'Chat Summary',
      'Condition / Stage',
      'Needs Human',
      'Staff Alert Reason',
      'AI Paused',
      'Messages',
      'Last Activity',
      'Last Bot Reply',
    ],
  ];

  for (const c of conversations || []) {
    const lastUserMsg = [...(c.messages || [])].reverse().find((m) => m.role === 'user');
    const summaryText = c.summary || (lastUserMsg ? lastUserMsg.text.slice(0, 140) : '');
    const paused = isChatPaused(c);
    rows.push([
      c.phone || '',
      c.name || '',
      c.interestedCourse || 'General',
      summaryText,
      c.needsHuman ? 'needs_human' : c.leadStage || 'new',
      c.needsHuman ? 'Yes' : 'No',
      c.needsHumanReason || '',
      paused ? 'Yes' : 'No',
      Array.isArray(c.messages) ? c.messages.length : 0,
      c.lastMessageAt || '',
      c.lastAiReplyAt || '',
    ]);
  }

  return rows.map((row) => row.map(escapeCsv).join(',')).join('\r\n');
}

module.exports = {
  getAiConfig,
  getPublicAiConfig,
  updateAiConfig,
  resolveApiKey,
  readMasterPrompt,
  writeMasterPrompt,
  listCourses,
  getCourse,
  createCourse,
  updateCourse,
  deleteCourse,
  listConversations,
  getConversation,
  upsertConversation,
  deleteConversation,
  isChatPaused,
  conversationsToCsv,
};
