import crypto from 'node:crypto';

const COOKIE_NAME = 'opentape_session';
const SESSION_TTL_SEC = 7 * 24 * 3600; // 7 days

// In-memory brute-force protection: max 10 failed attempts per IP per 15 minutes
const failedAttempts = new Map();
const MAX_FAILS = 10;
const WINDOW_MS = 15 * 60 * 1000;

export function isAuthEnabled() {
  return Boolean((process.env.AUTH_PASSWORD || '').trim());
}

export function getAuthUsername() {
  return (process.env.AUTH_USERNAME || 'admin').trim();
}

function getSigningSecret() {
  const explicit = (process.env.AUTH_SECRET || '').trim();
  if (explicit) {
    return crypto.createHash('sha256').update(explicit).digest();
  }
  const base = `${getAuthUsername()}:${(process.env.AUTH_PASSWORD || '').trim()}:opentape_session_v1`;
  return crypto.createHash('sha256').update(base).digest();
}

function sha256Buf(str) {
  return crypto.createHash('sha256').update(String(str)).digest();
}

export function verifyCredentials(username, password) {
  if (!isAuthEnabled()) return true;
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

function isSecureRequest(req) {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') {
    return true;
  }
  return Boolean(req.socket?.encrypted);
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
  if (isSecureRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req, res) {
  const parts = [
    `${COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isSecureRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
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
