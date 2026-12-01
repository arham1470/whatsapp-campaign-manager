const {
  getAiConfig,
  resolveApiKey,
  readMasterPrompt,
  listCourses,
} = require('./aiStore');

const VALID_STAGES = new Set([
  'new',
  'inquiring',
  'interested',
  'ready_to_register',
  'needs_human',
  'dismissed',
]);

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

  const metaRegex = /\[\[\s*META\s*:\s*(\{[\s\S]*?\})\s*\]\]/i;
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

async function callGemini({ apiKey, model, systemPrompt, turns, temperature }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model || 'gemini-2.5-flash'
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const contents = turns.map((t) => ({
    role: t.role === 'user' ? 'user' : 'model',
    parts: [{ text: t.text }],
  }));

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(35000),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: {
        temperature: Number.isFinite(temperature) ? temperature : 0.4,
        maxOutputTokens: 700,
      },
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message || `Gemini API error (${res.status})`;
    throw new Error(errMsg);
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p.text || '').join('').trim();
  if (!text) {
    throw new Error('Gemini returned an empty response.');
  }
  return text;
}

async function callOpenAiCompatible({ apiKey, model, baseUrl, systemPrompt, turns, temperature }) {
  const endpoint =
    baseUrl && baseUrl.trim()
      ? baseUrl.trim()
      : 'https://api.openai.com/v1/chat/completions';

  const messages = [
    { role: 'system', content: systemPrompt },
    ...turns.map((t) => ({ role: t.role, content: t.text })),
  ];

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    signal: AbortSignal.timeout(35000),
    body: JSON.stringify({
      model: model || 'gpt-4o-mini',
      messages,
      temperature: Number.isFinite(temperature) ? temperature : 0.4,
      max_tokens: 700,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message || `AI API error (${res.status})`;
    throw new Error(errMsg);
  }

  const text = data?.choices?.[0]?.message?.content?.trim() || '';
  if (!text) {
    throw new Error('AI API returned an empty response.');
  }
  return text;
}

/** Generate a Campus Marketing Ambassador reply for a conversation turn list. */
async function generateAmbassadorReply({
  historyMessages,
  campaignContext = '',
  studentName = '',
}) {
  const config = getAiConfig();
  const apiKey = resolveApiKey(config);
  if (!apiKey) {
    throw new Error('AI API key is not configured.');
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

  let rawText;
  if (config.provider === 'gemini') {
    rawText = await callGemini({
      apiKey,
      model: config.model,
      systemPrompt,
      turns,
      temperature: config.temperature,
    });
  } else {
    rawText = await callOpenAiCompatible({
      apiKey,
      model: config.model,
      baseUrl: config.provider === 'openai_compatible' ? config.baseUrl : '',
      systemPrompt,
      turns,
      temperature: config.temperature,
    });
  }

  const { replyText, meta } = parseAiOutput(rawText, courses);
  if (!replyText) {
    throw new Error('AI response was empty after parsing.');
  }

  return {
    replyText,
    meta,
    provider: config.provider,
    model: config.model,
  };
}

module.exports = {
  buildSystemPrompt,
  parseAiOutput,
  generateAmbassadorReply,
};
