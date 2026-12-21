import crypto from 'node:crypto';

const COOKIE_NAME = 'opentape_session';
const OAUTH_STATE_COOKIE = 'opentape_oauth_state';
const SESSION_TTL_SEC = 7 * 24 * 3600; // 7 days
const OAUTH_STATE_TTL_SEC = 600; // 10 minutes

// In-memory brute-force protection: max 10 failed password attempts per IP per 15 minutes
const failedAttempts = new Map();
const MAX_FAILS = 10;
const WINDOW_MS = 15 * 60 * 1000;

export function isPasswordAuthEnabled() {
  return Boolean((process.env.AUTH_PASSWORD || '').trim());
}

export function isGoogleAuthEnabled() {
  return Boolean(
    (process.env.GOOGLE_CLIENT_ID || '').trim() &&
      (process.env.GOOGLE_CLIENT_SECRET || '').trim()
  );
}

export function isAuthEnabled() {
  return isPasswordAuthEnabled() || isGoogleAuthEnabled();
}

export function getAuthUsername() {
  return (process.env.AUTH_USERNAME || 'admin').trim();
}

export function getGoogleConfig() {
  return {
    clientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
    clientSecret: (process.env.GOOGLE_CLIENT_SECRET || '').trim(),
    allowedEmailsRaw: (process.env.GOOGLE_ALLOWED_EMAILS || '').trim(),
    publicBaseUrl: (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, ''),
  };
}

export function isGoogleEmailAllowed(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return false;

  const raw = (process.env.GOOGLE_ALLOWED_EMAILS || '').trim();
  // Fail-closed: if GOOGLE_ALLOWED_EMAILS is unset, reject by default so private servers aren't exposed
  if (!raw) return false;
  if (raw === '*') return true;

  const allowlist = raw
    .split(/[,;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return allowlist.includes(normalized);
}

function getSigningSecret() {
  const explicit = (process.env.AUTH_SECRET || '').trim();
  if (explicit) {
    return crypto.createHash('sha256').update(explicit).digest();
  }
  const base = [
    getAuthUsername(),
    (process.env.AUTH_PASSWORD || '').trim(),
    (process.env.GOOGLE_CLIENT_SECRET || '').trim(),
    'opentape_session_v1',
  ].join(':');
  return crypto.createHash('sha256').update(base).digest();
}

function sha256Buf(str) {
  return crypto.createHash('sha256').update(String(str)).digest();
}

export function verifyCredentials(username, password) {
  if (!isPasswordAuthEnabled()) return false;
  const expectedUser = getAuthUsername();
  const expectedPass = (process.env.AUTH_PASSWORD || '').trim();
  const userOk = crypto.timingSafeEqual(sha256Buf(username.trim()), sha256Buf(expectedUser));
  const passOk = crypto.timingSafeEqual(sha256Buf(password), sha256Buf(expectedPass));
  return userOk && passOk;
}

export function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function checkLoginRateLimit(ip) {
  const now = Date.now();
  const rec = failedAttempts.get(ip);
  if (!rec) return { blocked: false };
  if (now > rec.resetAt) {
    failedAttempts.delete(ip);
    return { blocked: false };
  }
  if (rec.count >= MAX_FAILS) {
    const retryMinutes = Math.max(1, Math.ceil((rec.resetAt - now) / 60000));
    return { blocked: true, retryMinutes };
  }
  return { blocked: false };
}

export function recordFailedLogin(ip) {
  const now = Date.now();
  const rec = failedAttempts.get(ip);
  if (!rec || now > rec.resetAt) {
    failedAttempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    rec.count += 1;
  }
}

export function clearFailedLogin(ip) {
  failedAttempts.delete(ip);
}

function signPayload(payloadB64) {
  return crypto
    .createHmac('sha256', getSigningSecret())
    .update(payloadB64)
    .digest('base64url');
}

export function createSessionToken(username) {
  const payload = {
    u: username,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SEC,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(payloadB64);
  return `${payloadB64}.${sig}`;
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export function getAuthenticatedUser(req) {
  if (!isAuthEnabled()) {
    return getAuthUsername();
  }
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[COOKIE_NAME];
  if (!token || !token.includes('.')) return null;

  const [payloadB64, sig] = token.split('.');
  if (!payloadB64 || !sig) return null;

  const expectedSig = signPayload(payloadB64);
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload?.u || typeof payload.exp !== 'number') return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return String(payload.u);
  } catch {
    return null;
  }
}

export function isSecureRequest(req) {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') {
    return true;
  }
  return Boolean(req.socket?.encrypted);
}

export function resolvePublicOrigin(req) {
  const explicit = getGoogleConfig().publicBaseUrl;
  if (explicit) return explicit;
  const proto = isSecureRequest(req) ? 'https' : 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || '127.0.0.1:8080';
  const cleanHost = String(host).split(',')[0].trim();
  return `${proto}://${cleanHost}`;
}

function appendSetCookie(res, cookieStr) {
  const prev = res.getHeader('Set-Cookie');
  if (!prev) {
    res.setHeader('Set-Cookie', cookieStr);
  } else if (Array.isArray(prev)) {
    res.setHeader('Set-Cookie', [...prev, cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [String(prev), cookieStr]);
  }
}

export function setSessionCookie(req, res, username) {
  const token = createSessionToken(username);
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SEC}`,
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  appendSetCookie(res, parts.join('; '));
}

export function clearSessionCookie(req, res) {
  const parts = [
    `${COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  appendSetCookie(res, parts.join('; '));
}

export function createOAuthStateCookie(req, res) {
  const state = crypto.randomBytes(24).toString('base64url');
  const parts = [
    `${OAUTH_STATE_COOKIE}=${encodeURIComponent(state)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${OAUTH_STATE_TTL_SEC}`,
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  appendSetCookie(res, parts.join('; '));
  return state;
}

export function verifyAndClearOAuthState(req, res, receivedState) {
  const cookies = parseCookies(req.headers.cookie);
  const saved = cookies[OAUTH_STATE_COOKIE] || '';
  const clearParts = [
    `${OAUTH_STATE_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isSecureRequest(req)) clearParts.push('Secure');
  appendSetCookie(res, clearParts.join('; '));

  if (!saved || !receivedState) return false;
  const a = Buffer.from(saved);
  const b = Buffer.from(String(receivedState));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function getServerKeyStatus() {
  return {
    finnhub: Boolean((process.env.FINNHUB_API_KEY || '').trim()),
    ai: Boolean((process.env.AI_API_KEY || '').trim()),
    jev: Boolean((process.env.TYPESAFE_API_KEY || '').trim()),
    aiBaseUrl: (process.env.AI_BASE_URL || '').trim() || undefined,
    aiModel: (process.env.AI_MODEL || '').trim() || undefined,
  };
}
