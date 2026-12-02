const crypto = require('node:crypto');

const SESSION_COOKIE_NAME = 'wa_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const IS_PROD = process.env.NODE_ENV === 'production';

// Ephemeral fallback secret if SESSION_SECRET is not set (sessions reset on restart).
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

if (IS_PROD && (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.trim().length < 16)) {
  console.warn('[AUTH] WARNING: SESSION_SECRET env var is missing or <16 chars; using an ephemeral secret.');
}

const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || 'admin').trim();
const ENV_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ENV_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH || '';

let devFallbackPassword = '';
if (!ENV_PASSWORD && !ENV_PASSWORD_HASH) {
  if (IS_PROD) {
    console.error(
      '[AUTH] ERROR: Neither ADMIN_PASSWORD nor ADMIN_PASSWORD_HASH is set in production. Login is disabled until configured.'
    );
  } else {
    devFallbackPassword = crypto.randomBytes(12).toString('base64url');
    console.log(`[AUTH] Temporary dev login -> username: "${ADMIN_USERNAME}" | password: "${devFallbackPassword}"`);
  }
}

function isAuthConfigured() {
  return Boolean(ENV_PASSWORD || ENV_PASSWORD_HASH || devFallbackPassword);
}

/** Hash a plaintext password with a random salt using scrypt (`scrypt:<saltHex>:<hashHex>`). */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function safeEqualText(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) {
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyPasswordHash(password, storedHash) {
  const parts = String(storedHash || '').split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const expected = Buffer.from(hexHash, 'hex');
    const actual = crypto.scryptSync(String(password), salt, expected.length);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function verifyCredentials(username, password) {
  if (!isAuthConfigured()) return false;
  const userOk = safeEqualText(String(username || '').trim(), ADMIN_USERNAME);
  let passOk = false;
  if (ENV_PASSWORD_HASH) {
    passOk = verifyPasswordHash(password, ENV_PASSWORD_HASH);
  } else {
    const expected = ENV_PASSWORD || devFallbackPassword;
    passOk = safeEqualText(String(password || ''), expected);
  }
  return userOk && passOk;
}

function signPayload(payloadB64) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest('base64url');
}

function createSessionToken(username) {
  const now = Date.now();
  const payload = {
    u: username,
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(payloadB64);
  return `${payloadB64}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!payloadB64 || !sig) return null;

  const expectedSig = signPayload(payloadB64);
  if (!safeEqualText(sig, expectedSig)) return null;

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload || typeof payload.u !== 'string' || typeof payload.exp !== 'number') return null;
    if (Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers?.cookie;
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function getSessionFromRequest(req) {
  const cookies = parseCookies(req);
  return verifySessionToken(cookies[SESSION_COOKIE_NAME]);
}

function isHttpsRequest(req) {
  return Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https');
}

function setSessionCookie(req, res, token) {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req, res) {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function requireApiAuth(req, res, next) {
  const session = getSessionFromRequest(req);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  req.user = { username: session.u };
  next();
}

function requirePageAuth(req, res, next) {
  const session = getSessionFromRequest(req);
  if (!session) {
    const nextPath = encodeURIComponent(req.originalUrl || '/dashboard');
    return res.redirect(`/login?next=${nextPath}`);
  }
  req.user = { username: session.u };
  next();
}

/** Reject cross-origin state-changing requests (CSRF defense-in-depth). */
function requireSameOrigin(req, res, next) {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return next();
  }
  const host = req.get('host');
  const origin = req.get('origin');
  const referer = req.get('referer');

  const checkUrl = origin || referer;
  if (!checkUrl) {
    // Non-browser API clients without Origin/Referer are still gated by session cookie auth.
    return next();
  }
  try {
    const parsed = new URL(checkUrl);
    if (host && parsed.host === host) {
      return next();
    }
  } catch {
    // Fall through to 403
  }
  return res.status(403).json({ error: 'Cross-origin request blocked.' });
}

module.exports = {
  isAuthConfigured,
  hashPassword,
  verifyCredentials,
  createSessionToken,
  getSessionFromRequest,
  setSessionCookie,
  clearSessionCookie,
  requireApiAuth,
  requirePageAuth,
  requireSameOrigin,
};
