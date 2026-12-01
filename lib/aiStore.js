const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const AI_CONFIG_FILE = path.join(DATA_DIR, 'ai-config.json');
const COURSES_FILE = path.join(DATA_DIR, 'courses.json');
const CONVERSATIONS_FILE = path.join(DATA_DIR, 'ai-conversations.json');
const PROMPT_FILE = path.join(__dirname, '..', 'prompt', 'prompt.md');

const ALLOWED_PROVIDER_TYPES = new Set(['gemini', 'openai', 'openai_compatible']);

const DEFAULT_CONFIG = {
  enabled: false,
  provider: 'gemini', // legacy mirror of primary provider
  apiKey: '',
  model: 'gemini-2.5-flash',
  baseUrl: '',
  providers: [],
  providerTimeoutSec: 15,
  cooldownSec: 120,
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

function isLocalEndpoint(baseUrl) {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(
    String(baseUrl || '').trim()
  );
}

function defaultProviderLabel(type, model, preset) {
  if (preset && preset !== 'custom') {
    const labels = {
      gemini: 'Google Gemini',
      groq: 'Groq',
      openrouter: 'OpenRouter',
      cerebras: 'Cerebras',
      mistral: 'Mistral',
      github: 'GitHub Models',
      openai: 'OpenAI',
      ollama: 'Ollama (Local)',
    };
    if (labels[preset]) return labels[preset];
  }
  if (type === 'gemini') return 'Google Gemini';
  if (type === 'openai') return 'OpenAI';
  return model ? `Custom (${model})` : 'OpenAI-Compatible';
}

function inferPresetFromProvider(entry) {
  if (entry.preset && typeof entry.preset === 'string') return entry.preset.trim();
  if (entry.type === 'gemini') return 'gemini';
  if (entry.type === 'openai') return 'openai';
  const url = String(entry.baseUrl || '').toLowerCase();
  if (url.includes('groq.com')) return 'groq';
  if (url.includes('openrouter.ai')) return 'openrouter';
  if (url.includes('cerebras.ai')) return 'cerebras';
  if (url.includes('mistral.ai')) return 'mistral';
  if (url.includes('models.inference.ai.azure.com')) return 'github';
  if (isLocalEndpoint(url)) return 'ollama';
  return 'custom';
}

/** Resolve API key for a single provider entry from saved config or env vars. */
function resolveProviderApiKey(provider) {
  if (!provider || typeof provider !== 'object') return '';
  if (provider.apiKey && String(provider.apiKey).trim()) {
    return String(provider.apiKey).trim();
  }
  if (provider.type === 'gemini') {
    return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  }
  if (provider.type === 'openai') {
    return (process.env.OPENAI_API_KEY || process.env.AI_API_KEY || '').trim();
  }
  const url = String(provider.baseUrl || '').toLowerCase();
  if (url.includes('groq.com') && process.env.GROQ_API_KEY) {
    return process.env.GROQ_API_KEY.trim();
  }
  if (url.includes('openrouter.ai') && process.env.OPENROUTER_API_KEY) {
    return process.env.OPENROUTER_API_KEY.trim();
  }
  if (url.includes('mistral.ai') && process.env.MISTRAL_API_KEY) {
    return process.env.MISTRAL_API_KEY.trim();
  }
  if (url.includes('cerebras.ai') && process.env.CEREBRAS_API_KEY) {
    return process.env.CEREBRAS_API_KEY.trim();
  }
  return (process.env.AI_API_KEY || '').trim();
}

function isProviderUsable(provider) {
  if (!provider || provider.enabled === false) return false;
  if (provider.type === 'openai_compatible') {
    if (!provider.baseUrl || !/^https?:\/\//i.test(provider.baseUrl.trim())) return false;
    if (isLocalEndpoint(provider.baseUrl)) return true;
  }
  return Boolean(resolveProviderApiKey(provider));
}

function normalizeProviderList(rawSaved = {}) {
  if (Array.isArray(rawSaved.providers)) {
    return rawSaved.providers
      .filter((p) => p && typeof p === 'object')
      .map((p, idx) => {
        const type = ALLOWED_PROVIDER_TYPES.has(p.type) ? p.type : 'openai_compatible';
        const preset = inferPresetFromProvider({ ...p, type });
        const model = String(p.model || '').trim() || (type === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini');
        const baseUrl = String(p.baseUrl || '').trim();
        const name = String(p.name || '').trim() || `${defaultProviderLabel(type, model, preset)} #${idx + 1}`;
        return {
          id: String(p.id || '').trim() || crypto.randomUUID(),
          name,
          type,
          preset,
          model,
          baseUrl,
          apiKey: String(p.apiKey || '').trim(),
          enabled: p.enabled !== false,
        };
      });
  }

  // Backward-compatible migration from legacy single-provider fields
  const hasLegacy =
    Boolean(rawSaved.apiKey) ||
    Boolean(rawSaved.provider) ||
    Boolean(rawSaved.model) ||
    Boolean(rawSaved.baseUrl);

  if (hasLegacy) {
    const type = ALLOWED_PROVIDER_TYPES.has(rawSaved.provider) ? rawSaved.provider : 'gemini';
    const model = String(rawSaved.model || '').trim() || (type === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini');
    const baseUrl = String(rawSaved.baseUrl || '').trim();
    const preset = inferPresetFromProvider({ type, baseUrl });
    return [
      {
        id: 'primary-provider',
        name: defaultProviderLabel(type, model, preset),
        type,
        preset,
        model,
        baseUrl,
        apiKey: String(rawSaved.apiKey || '').trim(),
        enabled: true,
      },
    ];
  }

  return [];
}

/** Resolve first active API key (or 'local' for local endpoint) for readiness checks. */
function resolveApiKey(config) {
  const providers = Array.isArray(config?.providers) ? config.providers : [];
  for (const p of providers) {
    if (p.enabled === false) continue;
    const key = resolveProviderApiKey(p);
    if (key) return key;
    if (p.type === 'openai_compatible' && isLocalEndpoint(p.baseUrl)) return 'local';
  }
  if (config?.apiKey && String(config.apiKey).trim()) return String(config.apiKey).trim();
  if (config?.provider === 'gemini') {
    return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  }
  if (!providers.length) {
    return (process.env.OPENAI_API_KEY || process.env.AI_API_KEY || '').trim();
  }
  return '';
}

function getUsableProviders(config) {
  const providers = Array.isArray(config?.providers) ? config.providers : [];
  return providers.filter((p) => isProviderUsable(p));
}

function maskApiKey(key) {
  const clean = String(key || '').trim();
  if (!clean) return '';
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

function getAiConfig() {
  const saved = readJsonSafe(AI_CONFIG_FILE, {});
  const safeSaved = saved && typeof saved === 'object' ? saved : {};
  const providers = normalizeProviderList(safeSaved);
  return {
    ...DEFAULT_CONFIG,
    ...safeSaved,
    providers,
  };
}

function toPublicProvider(p) {
  const resolvedKey = resolveProviderApiKey(p);
  const local = p.type === 'openai_compatible' && isLocalEndpoint(p.baseUrl);
  const { apiKey: _secret, ...safe } = p;
  return {
    ...safe,
    isLocal: local,
    hasApiKey: Boolean(resolvedKey) || local,
    apiKeySource: p.apiKey && p.apiKey.trim() ? 'saved' : resolvedKey ? 'env' : local ? 'local' : 'none',
    apiKeyMasked: resolvedKey ? maskApiKey(resolvedKey) : local ? 'No key needed (Local)' : '',
  };
}

function getPublicAiConfig() {
  const cfg = getAiConfig();
  const resolvedKey = resolveApiKey(cfg);
  const usableProviders = getUsableProviders(cfg);
  const { apiKey: _secret, providers, ...safe } = cfg;
  return {
    ...safe,
    providers: providers.map(toPublicProvider),
    hasApiKey: usableProviders.length > 0 || Boolean(resolvedKey),
    enabledProviderCount: usableProviders.length,
    apiKeySource: cfg.apiKey && cfg.apiKey.trim() ? 'saved' : resolvedKey ? 'env' : 'none',
    apiKeyMasked: maskApiKey(resolvedKey),
  };
}

function sanitizeIncomingProviders(incomingList, currentProviders) {
  if (!Array.isArray(incomingList)) {
    throw new Error('providers must be an array.');
  }
  const existingMap = new Map((currentProviders || []).map((p) => [p.id, p]));
  const result = [];

  for (let i = 0; i < incomingList.length; i++) {
    const raw = incomingList[i];
    if (!raw || typeof raw !== 'object') continue;
    const id = String(raw.id || '').trim() || crypto.randomUUID();
    const existing = existingMap.get(id);

    const type = String(raw.type || existing?.type || 'gemini').trim();
    if (!ALLOWED_PROVIDER_TYPES.has(type)) {
      throw new Error(`Provider #${i + 1}: type must be gemini, openai, or openai_compatible.`);
    }

    const baseUrl =
      raw.baseUrl !== undefined ? String(raw.baseUrl || '').trim() : existing?.baseUrl || '';
    if (type === 'openai_compatible' && baseUrl && !/^https?:\/\//i.test(baseUrl)) {
      throw new Error(`Provider "${raw.name || `#${i + 1}`}": URL must start with http:// or https://.`);
    }
    if (type === 'openai_compatible' && raw.enabled !== false && !baseUrl) {
      throw new Error(`Provider "${raw.name || `#${i + 1}`}": Chat Completions URL is required when enabled.`);
    }

    const model =
      (raw.model !== undefined ? String(raw.model || '').trim() : existing?.model || '') ||
      (type === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini');

    const preset = String(raw.preset || existing?.preset || inferPresetFromProvider({ type, baseUrl })).trim();
    const name =
      (raw.name !== undefined ? String(raw.name || '').trim() : existing?.name || '') ||
      `${defaultProviderLabel(type, model, preset)} #${i + 1}`;

    let apiKey = existing?.apiKey || '';
    if (raw.clearApiKey === true) {
      apiKey = '';
    } else if (typeof raw.apiKey === 'string' && raw.apiKey.trim()) {
      apiKey = raw.apiKey.trim();
    }

    result.push({
      id,
      name: name.slice(0, 80),
      type,
      preset,
      model,
      baseUrl,
      apiKey,
      enabled: raw.enabled !== false,
    });
  }

  return result;
}

function updateAiConfig(patch = {}) {
  const current = getAiConfig();
  const next = { ...current };

  if (patch.enabled !== undefined) next.enabled = Boolean(patch.enabled);

  if (patch.providers !== undefined) {
    next.providers = sanitizeIncomingProviders(patch.providers, current.providers);
    const primary = next.providers.find((p) => p.enabled) || next.providers[0];
    if (primary) {
      next.provider = primary.type;
      next.model = primary.model;
      next.baseUrl = primary.baseUrl;
      next.apiKey = primary.apiKey;
    } else {
      next.apiKey = '';
    }
  } else {
    // Legacy single-provider patch support
    if (patch.provider !== undefined) {
      if (!ALLOWED_PROVIDER_TYPES.has(patch.provider)) {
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
  }

  if (patch.providerTimeoutSec !== undefined) {
    next.providerTimeoutSec = Math.min(60, Math.max(5, Number(patch.providerTimeoutSec) || 15));
  }
  if (patch.cooldownSec !== undefined) {
    next.cooldownSec = Math.min(3600, Math.max(0, Number(patch.cooldownSec) ?? 120));
  }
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
  resolveProviderApiKey,
  getUsableProviders,
  isLocalEndpoint,
  isProviderUsable,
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
