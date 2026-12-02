const {
  getAiConfig,
  resolveApiKey,
  resolveProviderApiKey,
  getUsableProviders,
  isLocalEndpoint,
  readMasterPrompt,
  listCourses,
} = require('./aiStore');
const { assertSafeOutboundUrl } = require('./ssrfGuard');

const VALID_STAGES = new Set([
  'new',
  'inquiring',
  'interested',
  'ready_to_register',
  'needs_human',
  'dismissed',
]);

// In-memory provider health & cooldown tracker: Map<providerId, statusObj>
const providerHealth = new Map();

function markProviderHealthy(id, latencyMs) {
  if (!id) return;
  providerHealth.set(id, {
    status: 'healthy',
    cooldownUntil: 0,
    lastError: '',
    lastSuccessAt: new Date().toISOString(),
    lastErrorAt: providerHealth.get(id)?.lastErrorAt || '',
    lastLatencyMs: Number.isFinite(latencyMs) ? latencyMs : null,
  });
}

function markProviderFailed(id, errorMessage, cooldownSec = 120) {
  if (!id) return;
  const now = Date.now();
  const prev = providerHealth.get(id) || {};
  const cooldownMs = Math.max(0, Number(cooldownSec) || 0) * 1000;
  providerHealth.set(id, {
    status: cooldownMs > 0 ? 'cooldown' : 'error',
    cooldownUntil: cooldownMs > 0 ? now + cooldownMs : 0,
    lastError: String(errorMessage || 'Request failed').slice(0, 220),
    lastSuccessAt: prev.lastSuccessAt || '',
    lastErrorAt: new Date(now).toISOString(),
    lastLatencyMs: prev.lastLatencyMs ?? null,
  });
}

function getProviderStatuses() {
  const now = Date.now();
  const out = {};
  for (const [id, info] of providerHealth.entries()) {
    const inCooldown = info.cooldownUntil > now;
    out[id] = {
      status: inCooldown ? 'cooldown' : info.lastError && !info.lastSuccessAt ? 'error' : 'healthy',
      cooldownRemainingSec: inCooldown ? Math.ceil((info.cooldownUntil - now) / 1000) : 0,
      lastError: info.lastError || '',
      lastSuccessAt: info.lastSuccessAt || '',
      lastErrorAt: info.lastErrorAt || '',
      lastLatencyMs: info.lastLatencyMs ?? null,
    };
  }
  return out;
}

function clearProviderCooldown(id) {
  if (id) providerHealth.delete(id);
}

/** Build the WhatsApp-adapted system prompt combining prompt.md, campus info, and open courses. */
function buildSystemPrompt({ config, courses, campaignContext = '', studentName = '' }) {
  const masterPrompt = readMasterPrompt();
  const activeCourses = (courses || []).filter(
    (c) => c.status === 'open' || c.status === 'upcoming'
  );
  const closedCourses = (courses || []).filter((c) => c.status === 'closed');

  const campusLines = [];
  if (config.campusName) {
    campusLines.push(`Campus Name: ${config.campusName}`);
  }
  if (config.campusInfo && config.campusInfo.trim()) {
    campusLines.push(config.campusInfo.trim());
  }
  const campusBlock = campusLines.length
    ? campusLines.join('\n')
    : 'No general campus profile text provided yet.';

  const openCoursesBlock = activeCourses.length
    ? activeCourses
        .map((c) => {
          const brochureFlag = c.brochure && c.brochure.path ? 'yes' : 'no';
          return [
            `=== COURSE ID: ${c.id} | STATUS: ${c.status.toUpperCase()} | TITLE: ${c.title} | BROCHURE_AVAILABLE: ${brochureFlag} ===`,
            c.details.trim(),
            '=== END COURSE ===',
          ].join('\n');
        })
        .join('\n\n')
    : 'No courses are currently marked OPEN or UPCOMING. Politely let the student know admissions team confirmation is required for upcoming intakes.';

  const closedBlock = closedCourses.length
    ? `\n\n[CLOSED / NOT CURRENTLY AVAILABLE COURSES]\nDo NOT promote these as open. Only state that intakes are currently closed if the student asks specifically:\n${closedCourses
        .map((c) => `- ${c.title} (CLOSED)`)
        .join('\n')}`
    : '';

  const contextBlock = [
    studentName ? `Student WhatsApp Name: ${studentName}` : '',
    campaignContext ? `Recent Outbound Campaign Context: ${campaignContext}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const whatsappAdaptation = `
## WHATSAPP AUTOMATION ADAPTATION (CRITICAL OVERRIDES FOR THIS CHANNEL)
1. You are replying directly to a real prospective student on *WhatsApp* (not an interactive booth simulation). Never print roleplay tags, internal thoughts, or wait-state descriptions.
2. Section 24 ("INITIAL ACTIVATION") adaptation: Do NOT repeat the greeting-only line if the student has already asked a question or mentioned a course. If their message is only a greeting (e.g. "Hi", "Hello", "Assalamu alaikum", "Kohomada"), reply with a warm short greeting and ask how you can help. If they asked a question right away, briefly welcome them and answer their exact question directly.
3. WhatsApp formatting: Use *single asterisks* for bold and _underscores_ for italic sparingly. NEVER use Markdown headings (# or ##) or Markdown tables (|---|), because WhatsApp does not render them.
4. Knowledge boundary: Only treat courses listed under [AVAILABLE COURSES & FULL DETAILS] (status OPEN or UPCOMING) as currently available. Never invent fees, dates, accreditation, or details missing from the provided text.
5. Hidden Control Metadata (REQUIRED ON EVERY REPLY):
   At the very end of your response, on a new final line, append EXACTLY one tag in this format:
   [[META:{"stage":"inquiring","course":"General","summary":"Short 8-15 word summary of student inquiry so far","needsHuman":false,"reason":"","brochureCourseId":null}]]
   - "stage": one of "new", "inquiring", "interested", "ready_to_register", "needs_human", "dismissed".
   - "course": the specific course title the student is asking about (e.g. "Diploma in IT"), or "General" if not specified yet.
   - "summary": a concise 8-16 word plain-text summary of who the student is, what they asked, and the current status (e.g. "A/L student interested in IT diploma; asked about total fees and weekend schedule").
   - "needsHuman": set true ONLY when the student wants to proceed with registration/payment now, asks an important factual question missing from the knowledge base that requires official staff confirmation, or is persistently hostile/rude. Otherwise false.
   - "reason": short 3-8 word note if needsHuman is true, else "".
   - "brochureCourseId": set to the exact COURSE ID string ONLY if the student explicitly asks for a brochure/flyer/prospectus/full details document AND that course has BROCHURE_AVAILABLE: yes. Otherwise null.
   The server strips this [[META:...]] line before sending your WhatsApp message, so everything above it must be 100% ready for the student to read.
`.trim();

  return [
    masterPrompt,
    whatsappAdaptation,
    `## [CAMPUS PROFILE]\n${campusBlock}`,
    `## [AVAILABLE COURSES & FULL DETAILS]\n${openCoursesBlock}${closedBlock}`,
    contextBlock ? `## [CURRENT STUDENT CONTEXT]\n${contextBlock}` : '',
  ]
    .filter(Boolean)
    .join('\n\n---\n\n');
}

/** Normalize conversation turns into alternating user/assistant messages ending with user. */
function prepareChatTurns(historyMessages, maxHistoryMessages) {
  const recent = (historyMessages || []).slice(-Math.max(4, maxHistoryMessages || 14));
  const merged = [];

  for (const msg of recent) {
    const text = String(msg?.text || '').trim();
    if (!text) continue;
    const role = msg.role === 'user' ? 'user' : 'assistant';
    if (merged.length > 0 && merged[merged.length - 1].role === role) {
      merged[merged.length - 1].text += `\n${text}`;
    } else {
      merged.push({ role, text });
    }
  }

  // Drop leading assistant turns if any so providers like Gemini always start with 'user'.
  while (merged.length > 0 && merged[0].role !== 'user') {
    merged.shift();
  }
  return merged;
}

/** Parse and strip the trailing [[META:{...}]] line from the model response. */
function parseAiOutput(rawText, courses) {
  let replyText = String(rawText || '').trim();
  const meta = {
    stage: 'inquiring',
    course: '',
    summary: '',
    needsHuman: false,
    reason: '',
    brochureCourseId: null,
  };

  const metaRegex = /\[\[\s*META\s*:\s*(\{[\s\S]*?\})\s*\]\]\s*$/i;
  const match = replyText.match(metaRegex);
  if (match) {
    replyText = replyText.replace(metaRegex, '').trim();
    try {
      const parsed = JSON.parse(match[1]);
      if (parsed && typeof parsed === 'object') {
        if (VALID_STAGES.has(parsed.stage)) meta.stage = parsed.stage;
        if (typeof parsed.course === 'string') meta.course = parsed.course.trim().slice(0, 100);
        if (typeof parsed.summary === 'string') meta.summary = parsed.summary.trim().slice(0, 220);
        meta.needsHuman = Boolean(parsed.needsHuman);
        meta.reason = typeof parsed.reason === 'string' ? parsed.reason.trim().slice(0, 140) : '';
        if (typeof parsed.brochureCourseId === 'string' && parsed.brochureCourseId.trim()) {
          const validCourse = (courses || []).find(
            (c) =>
              c.id === parsed.brochureCourseId.trim() &&
              (c.status === 'open' || c.status === 'upcoming') &&
              c.brochure?.path
          );
          if (validCourse) {
            meta.brochureCourseId = validCourse.id;
          }
        }
      }
    } catch {
      // Ignore malformed meta JSON while still stripping the tag
    }
  }

  // Clean up accidental leftover code fences if model wrapped META in backticks
  replyText = replyText.replace(/```(?:json)?\s*```$/i, '').trim();

  return { replyText, meta };
}

async function callGemini({ apiKey, model, systemPrompt, turns, temperature, timeoutMs = 15000, maxOutputTokens = 700 }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model || 'gemini-2.5-flash'
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const contents = turns.map((t) => ({
    role: t.role === 'user' ? 'user' : 'model',
    parts: [{ text: t.text }],
  }));

  const body = {
    contents,
    generationConfig: {
      temperature: Number.isFinite(temperature) ? temperature : 0.4,
      maxOutputTokens,
    },
  };
  if (systemPrompt) {
    body.systemInstruction = { parts: [{ text: systemPrompt }] };
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify(body),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message || `Gemini API error (${res.status})`;
    const err = new Error(errMsg);
    err.status = res.status;
    throw err;
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p.text || '').join('').trim();
  if (!text) {
    throw new Error('Gemini returned an empty response.');
  }
  return text;
}

async function callOpenAiCompatible({
  apiKey,
  model,
  baseUrl,
  systemPrompt,
  turns,
  temperature,
  timeoutMs = 15000,
  maxTokens = 700,
}) {
  const rawEndpoint =
    baseUrl && baseUrl.trim()
      ? baseUrl.trim()
      : 'https://api.openai.com/v1/chat/completions';
  const endpoint = await assertSafeOutboundUrl(rawEndpoint);

  const messages = [];
  if (systemPrompt) {
    messages.push({ role: 'system', content: systemPrompt });
  }
  messages.push(...turns.map((t) => ({ role: t.role, content: t.text })));

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (endpoint.toLowerCase().includes('openrouter.ai')) {
    headers['X-Title'] = 'WAManager AI Ambassador';
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model: model || 'gpt-4o-mini',
      messages,
      temperature: Number.isFinite(temperature) ? temperature : 0.4,
      max_tokens: maxTokens,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg =
      data?.error?.message ||
      (typeof data?.message === 'string' ? data.message : '') ||
      `AI API error (${res.status})`;
    const err = new Error(errMsg);
    err.status = res.status;
    throw err;
  }

  const content = data?.choices?.[0]?.message?.content;
  const text = (Array.isArray(content) ? content.map((c) => c?.text || '').join('') : String(content || '')).trim();
  if (!text) {
    throw new Error('AI API returned an empty response.');
  }
  return text;
}

async function invokeProvider({ provider, apiKey, systemPrompt, turns, temperature, timeoutMs, maxTokens }) {
  if (provider.type === 'gemini') {
    return callGemini({
      apiKey,
      model: provider.model,
      systemPrompt,
      turns,
      temperature,
      timeoutMs,
      maxOutputTokens: maxTokens,
    });
  }
  return callOpenAiCompatible({
    apiKey,
    model: provider.model,
    baseUrl: provider.type === 'openai_compatible' ? provider.baseUrl : '',
    systemPrompt,
    turns,
    temperature,
    timeoutMs,
    maxTokens,
  });
}

function buildOrderedCandidateProviders(config) {
  let candidates = getUsableProviders(config);
  if (candidates.length === 0) {
    const fallbackKey = resolveApiKey(config);
    if (fallbackKey && (!Array.isArray(config.providers) || config.providers.length === 0)) {
      candidates = [
        {
          id: 'legacy-primary',
          name: config.provider || 'Primary API',
          type: config.provider || 'gemini',
          model: config.model || 'gemini-2.5-flash',
          baseUrl: config.baseUrl || '',
          apiKey: fallbackKey,
          enabled: true,
        },
      ];
    }
  }
  if (candidates.length <= 1) return candidates;

  const now = Date.now();
  const ready = [];
  const cooling = [];
  for (const p of candidates) {
    const health = providerHealth.get(p.id);
    if (health && health.cooldownUntil > now) {
      cooling.push({ provider: p, until: health.cooldownUntil });
    } else {
      ready.push(p);
    }
  }
  // Prefer non-cooled providers first, then cooled ones sorted by earliest expiry as last resort.
  cooling.sort((a, b) => a.until - b.until);
  return [...ready, ...cooling.map((c) => c.provider)];
}

/** Generate a Campus Marketing Ambassador reply with automatic provider failover. */
async function generateAmbassadorReply({
  historyMessages,
  campaignContext = '',
  studentName = '',
}) {
  const config = getAiConfig();
  const candidates = buildOrderedCandidateProviders(config);
  if (candidates.length === 0) {
    throw new Error('No enabled AI API provider with a valid key is configured.');
  }

  const courses = listCourses();
  const systemPrompt = buildSystemPrompt({
    config,
    courses,
    campaignContext,
    studentName,
  });

  const turns = prepareChatTurns(historyMessages, config.maxHistoryMessages);
  if (turns.length === 0) {
    throw new Error('No user message provided for AI reply.');
  }

  const timeoutMs = Math.min(60, Math.max(5, Number(config.providerTimeoutSec) || 15)) * 1000;
  const baseCooldownSec = Math.min(3600, Math.max(0, Number(config.cooldownSec) ?? 120));
  const attempts = [];

  for (const provider of candidates) {
    const apiKey = resolveProviderApiKey(provider);
    if (!apiKey && !(provider.type === 'openai_compatible' && isLocalEndpoint(provider.baseUrl))) {
      continue;
    }

    const startedAt = Date.now();
    try {
      const rawText = await invokeProvider({
        provider,
        apiKey,
        systemPrompt,
        turns,
        temperature: config.temperature,
        timeoutMs,
        maxTokens: 700,
      });

      const { replyText, meta } = parseAiOutput(rawText, courses);
      if (!replyText) {
        throw new Error('AI response was empty after parsing.');
      }

      const latencyMs = Date.now() - startedAt;
      markProviderHealthy(provider.id, latencyMs);
      attempts.push({
        id: provider.id,
        name: provider.name,
        model: provider.model,
        ok: true,
        latencyMs,
      });

      return {
        replyText,
        meta,
        provider: provider.type,
        providerId: provider.id,
        providerName: provider.name,
        model: provider.model,
        failoverUsed: attempts.length > 1,
        attempts,
      };
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const msg = err?.name === 'TimeoutError'
        ? `Timed out after ${Math.round(timeoutMs / 1000)}s`
        : err?.message || 'Unknown error';
      // Rate-limit (429) or auth failures get full cooldown; transient errors also cool down briefly
      const cooldownForErr = err?.status === 429 || err?.status === 401 || err?.status === 403
        ? Math.max(baseCooldownSec, baseCooldownSec > 0 ? 60 : 0)
        : baseCooldownSec;

      markProviderFailed(provider.id, msg, cooldownForErr);
      attempts.push({
        id: provider.id,
        name: provider.name,
        model: provider.model,
        ok: false,
        error: msg,
        latencyMs,
      });
      console.warn(`[AI] Provider "${provider.name}" (${provider.model}) failed: ${msg}. Trying next...`);
    }
  }

  const summary = attempts
    .map((a) => `${a.name}: ${a.error}`)
    .join(' | ');
  throw new Error(`All configured AI providers failed. ${summary}`);
}

/** Test a single provider config (uses saved key by id if raw apiKey is omitted). */
async function testAiProvider(candidate = {}) {
  const config = getAiConfig();
  const saved = (config.providers || []).find((p) => p.id === candidate.id);

  const type = String(candidate.type || saved?.type || 'gemini').trim();
  const model = String(candidate.model || saved?.model || (type === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini')).trim();
  const baseUrl = String(candidate.baseUrl !== undefined ? candidate.baseUrl : saved?.baseUrl || '').trim();
  const name = String(candidate.name || saved?.name || type).trim();
  const rawKey = typeof candidate.apiKey === 'string' && candidate.apiKey.trim()
    ? candidate.apiKey.trim()
    : saved?.apiKey || '';

  const provider = {
    id: candidate.id || saved?.id || 'test-provider',
    name,
    type,
    model,
    baseUrl,
    apiKey: rawKey,
    enabled: true,
  };

  if (type === 'openai_compatible' && !baseUrl) {
    throw new Error('Chat Completions URL is required for OpenAI-compatible providers.');
  }

  const apiKey = resolveProviderApiKey(provider);
  const local = type === 'openai_compatible' && isLocalEndpoint(baseUrl);
  if (!apiKey && !local) {
    throw new Error('API key is required to test this provider.');
  }

  const timeoutMs = Math.min(60, Math.max(5, Number(config.providerTimeoutSec) || 15)) * 1000;
  const startedAt = Date.now();
  try {
    const reply = await invokeProvider({
      provider,
      apiKey,
      systemPrompt: 'You are a connectivity test assistant. Reply briefly with "OK".',
      turns: [{ role: 'user', text: 'Reply with OK' }],
      temperature: 0,
      timeoutMs,
      maxTokens: 32,
    });
    const latencyMs = Date.now() - startedAt;
    if (saved) markProviderHealthy(saved.id, latencyMs);
    return {
      ok: true,
      name,
      model,
      latencyMs,
      sampleReply: reply.slice(0, 80),
    };
  } catch (err) {
    const msg = err?.name === 'TimeoutError'
      ? `Timed out after ${Math.round(timeoutMs / 1000)}s`
      : err?.message || 'Test request failed';
    if (saved) markProviderFailed(saved.id, msg, 0);
    throw new Error(msg);
  }
}

module.exports = {
  buildSystemPrompt,
  parseAiOutput,
  generateAmbassadorReply,
  testAiProvider,
  getProviderStatuses,
  clearProviderCooldown,
};
