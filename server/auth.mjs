import crypto from 'node:crypto';

const COOKIE_NAME = 'opentape_session';
const OAUTH_STATE_COOKIE = 'opentape_oauth_state';
const SESSION_TTL_SEC = 7 * 24 * 3600; // 7 days
const OAUTH_STATE_TTL_SEC = 600; // 10 minutes

export function isDevAuthBypassed() {
  return process.env.DEV_BYPASS_AUTH === 'true';
}

export function isGoogleConfigured() {
  return Boolean(
    (process.env.GOOGLE_CLIENT_ID || '').trim() &&
      (process.env.GOOGLE_CLIENT_SECRET || '').trim()
  );
}

/**
 * Google account login is strictly enforced unless DEV_BYPASS_AUTH=true is explicitly set.
 */
export function isAuthEnforced() {
  return !isDevAuthBypassed();
}

export function getGoogleConfig() {
  return {
    clientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
    clientSecret: (process.env.GOOGLE_CLIENT_SECRET || '').trim(),
    allowedEmailsRaw: (process.env.GOOGLE_ALLOWED_EMAILS || '').trim(),
    publicBaseUrl: (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, ''),
  };
}

/**
 * If GOOGLE_ALLOWED_EMAILS is configured (comma-separated), restrict to those verified Gmail accounts.
 * Otherwise (or if '*'), allow any verified Google account — each account gets its own isolated encrypted vault.
 */
export function isGoogleEmailAllowed(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return false;

  const raw = (process.env.GOOGLE_ALLOWED_EMAILS || '').trim();
  if (!raw || raw === '*') return true;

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
    (process.env.GOOGLE_CLIENT_ID || '').trim(),
    (process.env.GOOGLE_CLIENT_SECRET || '').trim(),
    'opentape_google_session_v2',
  ].join(':');
  return crypto.createHash('sha256').update(base).digest();
}

function signPayload(payloadB64) {
  return crypto
    .createHmac('sha256', getSigningSecret())
    .update(payloadB64)
    .digest('base64url');
}

export function createSessionToken(profile) {
  const payload = {
    sub: String(profile.sub),
    email: String(profile.email),
    name: String(profile.name || profile.email),
    picture: String(profile.picture || ''),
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
  if (isDevAuthBypassed()) {
    return {
      sub: 'dev-local-user',
      email: 'dev@localhost',
      name: 'Local Dev',
      picture: '',
    };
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
    if (!payload?.sub || !payload?.email || typeof payload.exp !== 'number') return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return {
      sub: String(payload.sub),
      email: String(payload.email),
      name: String(payload.name || payload.email),
      picture: String(payload.picture || ''),
    };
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

export function setSessionCookie(req, res, profile) {
  const token = createSessionToken(profile);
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
