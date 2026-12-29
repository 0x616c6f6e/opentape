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

const SECRET_FIELDS = [
  'finnhubKey',
  'aiApiKey',
  'aiKeyOpenai',
  'aiKeySub2api',
  'aiKeyGemini',
  'aiKeyDeepseek',
  'aiKeyCustom',
  'jevApiKey',
  'proxyUrl',
  'webhookUrl',
  'exchangeApiKey',
  'exchangeApiSecret',
  'exchangePassphrase',
];

export const AI_PROVIDER_SECRET_FIELD = {
  openai: 'aiKeyOpenai',
  sub2api: 'aiKeySub2api',
  gemini: 'aiKeyGemini',
  deepseek: 'aiKeyDeepseek',
  custom: 'aiKeyCustom',
};

const DEFAULT_AI_PROVIDER_URLS = {
  openai: 'https://api.openai.com/v1',
  sub2api: 'https://your-sub2api.example.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  deepseek: 'https://api.deepseek.com/v1',
  custom: 'http://127.0.0.1:11434/v1',
};

function defaultAIProviders() {
  return {
    openai: { baseUrl: DEFAULT_AI_PROVIDER_URLS.openai, protocol: 'auto' },
    sub2api: { baseUrl: DEFAULT_AI_PROVIDER_URLS.sub2api, protocol: 'auto' },
    gemini: { baseUrl: DEFAULT_AI_PROVIDER_URLS.gemini, protocol: 'auto' },
    deepseek: { baseUrl: DEFAULT_AI_PROVIDER_URLS.deepseek, protocol: 'auto' },
    custom: { baseUrl: DEFAULT_AI_PROVIDER_URLS.custom, protocol: 'auto' },
  };
}

function defaultAIModules(provider = 'openai') {
  return {
    L1: { provider, model: 'gpt-5.6-luna' },
    L2: { provider, model: 'gpt-6.1-terra' },
    L3: { provider, model: 'gpt-6.2-sol' },
    L4: { provider, model: 'gpt-6-astra' },
    translator: { provider, model: 'gpt-5.6-luna' },
  };
}

function defaultVaultRecord(user) {
  return {
    userId: user.sub,
    email: user.email,
    updatedAt: Math.floor(Date.now() / 1000),
    secrets: {
      finnhubKey: '',
      aiApiKey: '',
      aiKeyOpenai: '',
      aiKeySub2api: '',
      aiKeyGemini: '',
      aiKeyDeepseek: '',
      aiKeyCustom: '',
      jevApiKey: '',
      proxyUrl: '',
      webhookUrl: '',
      exchangeApiKey: '',
      exchangeApiSecret: '',
      exchangePassphrase: '',
    },
    preferences: {
      theme: 'dark',
      colorScheme: 'green-up',
      showGrid: true,
      showPriceLine: true,
      crosshairMagnet: false,
      usProvider: 'sina',
      cryptoProvider: 'auto',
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
      aiProviders: defaultAIProviders(),
      aiModules: defaultAIModules('openai'),
      aiReasoningInEnglish: true,
      aiTranslateToZh: true,
      aiDefaultDeskTier: 'L2',
      aiAutoAnalyzeNews: false,
      aiHighImpactThreshold: 7,
      jevEndpoint: 'https://api.typesafe.ai/v1/systemone',
      jevModel: 'jev-latest',
      jevAutoScreenNews: true,
      jevHighImpactOnlyAlert: false,
      webhookEnabled: false,
      webhookFormat: 'auto',
      webhookChannel: '',
      webhookMinImpact: 7,
      webhookSentimentFilter: 'directional',
      webhookPushOnAINews: true,
      webhookPushOnJevSignal: true,
      webhookPushOnPriceAlert: true,
      portfolioRisk: {
        enabled: true,
        maxOpenPositions: 3,
        dailyLossLimitPct: 3,
        maxConsecutiveLosses: 3,
        cooldownAction: 'half_size',
      },
      cryptoScannerAutoPush: false,
      cryptoScannerMinScore: 85,
      cryptoScannerIntervalMin: 15,
      exchangeId: 'bybit',
      exchangeTestnet: true,
      exchangeMaxOrderUsd: 100,
    },
    newsConfig: null,
    serverTasks: [],
    serverEvents: [],
    serverNewsState: {
      lastCollectedAt: 0,
      hydrated: false,
      seenIds: [],
      pushedKeys: [],
    },
  };
}

export function isAllowedSecretField(field) {
  return SECRET_FIELDS.includes(field);
}

export function getProviderApiKeyFromVault(vault, provider) {
  const s = vault?.secrets || {};
  const secretKey = AI_PROVIDER_SECRET_FIELD[provider];
  if (secretKey && s[secretKey]) {
    return String(s[secretKey]).trim();
  }
  const legacyProvider = vault?.preferences?.aiProvider || 'openai';
  if ((!provider || provider === legacyProvider) && s.aiApiKey) {
    return String(s.aiApiKey).trim();
  }
  return '';
}

export function getProviderChannelFromVault(vault, provider) {
  const p = provider || vault?.preferences?.aiProvider || 'openai';
  const stored = vault?.preferences?.aiProviders?.[p];
  if (stored && typeof stored === 'object') {
    return {
      baseUrl: String(stored.baseUrl || DEFAULT_AI_PROVIDER_URLS[p] || '').trim(),
      protocol: String(stored.protocol || 'auto').trim(),
    };
  }
  if (p === vault?.preferences?.aiProvider && vault?.preferences?.aiBaseUrl) {
    return {
      baseUrl: String(vault.preferences.aiBaseUrl).trim(),
      protocol: String(vault.preferences.aiProtocol || 'auto').trim(),
    };
  }
  return {
    baseUrl: DEFAULT_AI_PROVIDER_URLS[p] || '',
    protocol: 'auto',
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
    const mergedSecrets = { ...fallback.secrets, ...(decrypted.secrets || {}) };
    const rawPrefs = decrypted.preferences || {};
    const legacyProvider =
      rawPrefs.aiProvider && AI_PROVIDER_SECRET_FIELD[rawPrefs.aiProvider]
        ? rawPrefs.aiProvider
        : 'openai';

    // Seamless migration: copy legacy single aiApiKey into its provider-specific slot if empty
    const legacySecretField = AI_PROVIDER_SECRET_FIELD[legacyProvider];
    if (mergedSecrets.aiApiKey && legacySecretField && !mergedSecrets[legacySecretField]) {
      mergedSecrets[legacySecretField] = mergedSecrets.aiApiKey;
    }

    // Seamless migration: populate aiProviders with defaults + legacy aiBaseUrl/aiProtocol
    const mergedProviders = defaultAIProviders();
    if (rawPrefs.aiBaseUrl && mergedProviders[legacyProvider]) {
      mergedProviders[legacyProvider] = {
        baseUrl: String(rawPrefs.aiBaseUrl).trim(),
        protocol: String(rawPrefs.aiProtocol || 'auto').trim(),
      };
    }
    if (rawPrefs.aiProviders && typeof rawPrefs.aiProviders === 'object') {
      for (const pid of Object.keys(mergedProviders)) {
        const saved = rawPrefs.aiProviders[pid];
        if (saved && typeof saved === 'object') {
          mergedProviders[pid] = {
            baseUrl: String(saved.baseUrl || mergedProviders[pid].baseUrl).trim(),
            protocol: String(saved.protocol || mergedProviders[pid].protocol || 'auto').trim(),
          };
        }
      }
    }

    // Seamless migration: populate aiModules from legacy single-provider tier models if not yet set
    const mergedModules = {
      L1: {
        provider: legacyProvider,
        model: String(rawPrefs.aiModelFast || fallback.preferences.aiModelFast),
      },
      L2: {
        provider: legacyProvider,
        model: String(
          rawPrefs.aiModelStandard || rawPrefs.aiModel || fallback.preferences.aiModelStandard
        ),
      },
      L3: {
        provider: legacyProvider,
        model: String(rawPrefs.aiModelDeep || fallback.preferences.aiModelDeep),
      },
      L4: {
        provider: legacyProvider,
        model: String(rawPrefs.aiModelFlagship || fallback.preferences.aiModelFlagship),
      },
      translator: {
        provider: legacyProvider,
        model: String(
          rawPrefs.aiModelTranslator || rawPrefs.aiModelFast || fallback.preferences.aiModelTranslator
        ),
      },
    };
    if (rawPrefs.aiModules && typeof rawPrefs.aiModules === 'object') {
      for (const slot of ['L1', 'L2', 'L3', 'L4', 'translator']) {
        const savedSlot = rawPrefs.aiModules[slot];
        if (savedSlot && typeof savedSlot === 'object') {
          const slotProvider =
            savedSlot.provider && AI_PROVIDER_SECRET_FIELD[savedSlot.provider]
              ? savedSlot.provider
              : mergedModules[slot].provider;
          mergedModules[slot] = {
            provider: slotProvider,
            model: String(savedSlot.model || mergedModules[slot].model).trim(),
          };
        }
      }
    }

    return {
      ...fallback,
      ...decrypted,
      secrets: mergedSecrets,
      preferences: {
        ...fallback.preferences,
        ...rawPrefs,
        aiProviders: mergedProviders,
        aiModules: mergedModules,
      },
      serverTasks: Array.isArray(decrypted.serverTasks) ? decrypted.serverTasks : [],
      serverEvents: Array.isArray(decrypted.serverEvents) ? decrypted.serverEvents : [],
      serverNewsState: {
        lastCollectedAt: Number(decrypted.serverNewsState?.lastCollectedAt) || 0,
        hydrated: Boolean(decrypted.serverNewsState?.hydrated),
        seenIds: Array.isArray(decrypted.serverNewsState?.seenIds)
          ? decrypted.serverNewsState.seenIds
          : [],
        pushedKeys: Array.isArray(decrypted.serverNewsState?.pushedKeys)
          ? decrypted.serverNewsState.pushedKeys
          : [],
      },
    };
  } catch {
    return fallback;
  }
}

export function loadAllUserVaultsForDaemon() {
  try {
    if (!fs.existsSync(USERS_DIR)) return [];
    const files = fs.readdirSync(USERS_DIR).filter((f) => f.endsWith('.vault.json'));
    const list = [];
    for (const file of files) {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(USERS_DIR, file), 'utf8'));
        const decrypted = decryptJson(raw);
        if (!decrypted?.userId) continue;
        const user = {
          sub: String(decrypted.userId),
          email: String(decrypted.email || ''),
        };
        const vault = loadUserVault(user);
        list.push({ user, vault });
      } catch {
        // skip corrupted or foreign-key vault files
      }
    }
    return list;
  } catch {
    return [];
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
    serverTasks:
      Array.isArray(patch.serverTasks) ? patch.serverTasks : current.serverTasks || [],
    serverEvents:
      Array.isArray(patch.serverEvents) ? patch.serverEvents : current.serverEvents || [],
    serverNewsState:
      patch.serverNewsState && typeof patch.serverNewsState === 'object'
        ? patch.serverNewsState
        : current.serverNewsState,
  };

  if (patch.secrets && typeof patch.secrets === 'object') {
    for (const key of SECRET_FIELDS) {
      if (typeof patch.secrets[key] === 'string') {
        const cleanVal = patch.secrets[key].trim();
        next.secrets[key] = cleanVal;
        // If clearing a provider key that matches legacy aiProvider, also clear legacy aiApiKey so fallback doesn't resurrect it
        if (!cleanVal && key !== 'aiApiKey') {
          const legacyProvider = next.preferences?.aiProvider || 'openai';
          if (AI_PROVIDER_SECRET_FIELD[legacyProvider] === key) {
            next.secrets.aiApiKey = '';
          }
        }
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
  const mk = (val) => ({
    configured: Boolean(val),
    masked: maskSecret(val),
  });
  return {
    email: vault.email,
    updatedAt: vault.updatedAt,
    preferences: vault.preferences,
    newsConfig: vault.newsConfig,
    secretStatus: {
      finnhubKey: mk(s.finnhubKey),
      aiApiKey: mk(s.aiApiKey),
      aiKeyOpenai: mk(s.aiKeyOpenai),
      aiKeySub2api: mk(s.aiKeySub2api),
      aiKeyGemini: mk(s.aiKeyGemini),
      aiKeyDeepseek: mk(s.aiKeyDeepseek),
      aiKeyCustom: mk(s.aiKeyCustom),
      jevApiKey: mk(s.jevApiKey),
      proxyUrl: {
        configured: Boolean(s.proxyUrl),
        masked: maskProxyUrl(s.proxyUrl),
      },
      webhookUrl: {
        configured: Boolean(s.webhookUrl),
        masked: maskWebhookUrl(s.webhookUrl),
      },
      exchangeApiKey: mk(s.exchangeApiKey),
      exchangeApiSecret: mk(s.exchangeApiSecret),
      exchangePassphrase: mk(s.exchangePassphrase),
    },
  };
}

export function maskWebhookUrl(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    const segs = u.pathname.split('/').filter(Boolean);
    const tail = segs.length > 0 ? segs[segs.length - 1] : '';
    const maskedTail =
      tail.length > 8 ? `${tail.slice(0, 4)}••••${tail.slice(-4)}` : '••••';
    return `${u.origin}/${segs.slice(0, -1).join('/')}${segs.length > 1 ? '/' : ''}${maskedTail}`;
  } catch {
    return maskSecret(s);
  }
}

export function getUserProxyConfig(vault) {
  return {
    enabled: Boolean(vault.preferences?.proxyEnabled && vault.secrets?.proxyUrl),
    url: vault.secrets?.proxyUrl || '',
  };
}
