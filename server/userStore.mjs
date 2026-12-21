import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '../data'));
const USERS_DIR = path.join(DATA_DIR, 'users');

function ensureUsersDir() {
  if (!fs.existsSync(USERS_DIR)) {
    fs.mkdirSync(USERS_DIR, { recursive: true });
  }
}

function getMasterEncryptionKey() {
  const seed =
    (process.env.DATA_ENCRYPTION_KEY || '').trim() ||
    (process.env.AUTH_SECRET || '').trim() ||
    (process.env.GOOGLE_CLIENT_SECRET || '').trim() ||
    'opentape_local_dev_vault_key_v1';
  return crypto.createHash('sha256').update(`opentape:aes256gcm:${seed}`).digest();
}

function userFilePath(userId) {
  const safeHash = crypto.createHash('sha256').update(String(userId)).digest('hex');
  return path.join(USERS_DIR, `${safeHash}.vault.json`);
}

function encryptJson(obj) {
  const key = getMasterEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(obj), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  };
}

function decryptJson(envelope) {
  if (!envelope || envelope.alg !== 'aes-256-gcm') {
    throw new Error('Unsupported vault format');
  }
  const key = getMasterEncryptionKey();
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const data = Buffer.from(envelope.data, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return JSON.parse(decrypted.toString('utf8'));
}

export function maskSecret(value) {
  const s = String(value || '').trim();
  if (!s) return '';
  if (s.length <= 8) return `${s.slice(0, 2)}••••`;
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

export function maskProxyUrl(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.username || u.password) {
      u.username = '***';
      u.password = '***';
      return u.toString().replace(/\/$/, '');
    }
    return s;
  } catch {
    return maskSecret(s);
  }
}

function defaultVaultRecord(user) {
  return {
    userId: user.sub,
    email: user.email,
    updatedAt: Math.floor(Date.now() / 1000),
    secrets: {
      finnhubKey: '',
      aiApiKey: '',
      jevApiKey: '',
      proxyUrl: '',
    },
    preferences: {
      theme: 'dark',
      colorScheme: 'green-up',
      showGrid: true,
      showPriceLine: true,
      crosshairMagnet: false,
      usProvider: 'sina',
      usRefreshSeconds: 10,
      proxyEnabled: false,
      aiProvider: 'openai',
      aiProtocol: 'auto',
      aiBaseUrl: 'https://api.openai.com/v1',
      aiModel: 'gpt-6.1-terra',
      aiModelFast: 'gpt-5.6-luna',
      aiModelStandard: 'gpt-6.1-terra',
      aiModelDeep: 'gpt-6.2-sol',
      aiModelFlagship: 'gpt-6-astra',
      aiModelTranslator: 'gpt-5.6-luna',
      aiReasoningInEnglish: true,
      aiTranslateToZh: true,
      aiDefaultDeskTier: 'L2',
      aiAutoAnalyzeNews: false,
      aiHighImpactThreshold: 7,
      jevEndpoint: 'https://api.typesafe.ai/v1/systemone',
      jevModel: 'jev-latest',
      jevAutoScreenNews: true,
      jevHighImpactOnlyAlert: false,
    },
    newsConfig: null,
  };
}

export function loadUserVault(user) {
  const fallback = defaultVaultRecord(user);
  try {
    const file = userFilePath(user.sub);
    if (!fs.existsSync(file)) {
      return fallback;
    }
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const decrypted = decryptJson(raw);
    return {
      ...fallback,
      ...decrypted,
      secrets: { ...fallback.secrets, ...(decrypted.secrets || {}) },
      preferences: { ...fallback.preferences, ...(decrypted.preferences || {}) },
    };
  } catch {
    return fallback;
  }
}

export function saveUserVault(user, nextVault) {
  try {
    ensureUsersDir();
    const file = userFilePath(user.sub);
    const record = {
      ...nextVault,
      userId: user.sub,
      email: user.email,
      updatedAt: Math.floor(Date.now() / 1000),
    };
    const encrypted = encryptJson(record);
    const tmpFile = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(encrypted), { mode: 0o600 });
    fs.renameSync(tmpFile, file);
    return record;
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? err.code : '';
    if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
      throw new Error(
        `服务端数据目录无写入权限 (${USERS_DIR})，请检查 Docker 卷挂载权限或拉取最新镜像`
      );
    }
    throw err;
  }
}

export function checkVaultStorageWritable() {
  try {
    ensureUsersDir();
    const probe = path.join(USERS_DIR, `.write-test-${process.pid}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return { ok: true, dir: USERS_DIR };
  } catch (err) {
    return {
      ok: false,
      dir: USERS_DIR,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function updateUserVault(user, patch) {
  const current = loadUserVault(user);
  const next = {
    ...current,
    preferences: {
      ...current.preferences,
      ...(patch.preferences && typeof patch.preferences === 'object' ? patch.preferences : {}),
    },
    secrets: { ...current.secrets },
    newsConfig:
      patch.newsConfig !== undefined ? patch.newsConfig : current.newsConfig,
  };

  if (patch.secrets && typeof patch.secrets === 'object') {
    for (const key of ['finnhubKey', 'aiApiKey', 'jevApiKey', 'proxyUrl']) {
      if (typeof patch.secrets[key] === 'string') {
        next.secrets[key] = patch.secrets[key].trim();
      }
    }
  }

  return saveUserVault(user, next);
}

/**
 * Safe client-facing representation of a user's vault:
 * NEVER returns plaintext API keys or proxy credentials!
 */
export function toPublicVault(vault) {
  const s = vault.secrets || {};
  return {
    email: vault.email,
    updatedAt: vault.updatedAt,
    preferences: vault.preferences,
    newsConfig: vault.newsConfig,
    secretStatus: {
      finnhubKey: {
        configured: Boolean(s.finnhubKey),
        masked: maskSecret(s.finnhubKey),
      },
      aiApiKey: {
        configured: Boolean(s.aiApiKey),
        masked: maskSecret(s.aiApiKey),
      },
      jevApiKey: {
        configured: Boolean(s.jevApiKey),
        masked: maskSecret(s.jevApiKey),
      },
      proxyUrl: {
        configured: Boolean(s.proxyUrl),
        masked: maskProxyUrl(s.proxyUrl),
      },
    },
  };
}

export function getUserProxyConfig(vault) {
  return {
    enabled: Boolean(vault.preferences?.proxyEnabled && vault.secrets?.proxyUrl),
    url: vault.secrets?.proxyUrl || '',
  };
}
