import { MarketType, PriceAlert, ThemeMode } from './market';
import { USProvider } from '../services/usStockService';
import { CryptoProvider } from '../services/cryptoService';
import { DEFAULT_PAPER_ACCOUNT, PaperAccountState } from '../services/quantEngine';

export type ColorScheme = 'green-up' | 'red-up';
export type AIProviderPreset = 'openai' | 'sub2api' | 'gemini' | 'deepseek' | 'custom';
export type AIProtocol =
  | 'auto'
  | 'openai-chat'
  | 'openai-responses'
  | 'anthropic'
  | 'antigravity';
export type AITier = 'L1' | 'L2' | 'L3' | 'L4';
export type AIModuleId = AITier | 'translator';
export type WebhookFormat =
  | 'auto'
  | 'serverchan'
  | 'feishu'
  | 'dingtalk'
  | 'wecom'
  | 'discord'
  | 'telegram'
  | 'bark'
  | 'generic';
export type WebhookSentimentFilter = 'directional' | 'all';
export type ExchangeId = 'binance' | 'bybit' | 'okx' | 'gate';

export interface PortfolioRiskConfig {
  enabled: boolean;
  maxOpenPositions: number; // 0 = unlimited
  dailyLossLimitPct: number; // e.g. 3 = halt new opens if UTC daily realized PnL <= -3%
  maxConsecutiveLosses: number; // e.g. 3 = trigger cooldown after 3 consecutive losses
  cooldownAction: 'half_size' | 'pause';
}

export const DEFAULT_PORTFOLIO_RISK: PortfolioRiskConfig = {
  enabled: true,
  maxOpenPositions: 3,
  dailyLossLimitPct: 3,
  maxConsecutiveLosses: 3,
  cooldownAction: 'half_size',
};

export type AIProviderSecretField =
  | 'aiKeyOpenai'
  | 'aiKeySub2api'
  | 'aiKeyGemini'
  | 'aiKeyDeepseek'
  | 'aiKeyCustom';

export const AI_PROVIDER_SECRET_MAP: Record<AIProviderPreset, AIProviderSecretField> = {
  openai: 'aiKeyOpenai',
  sub2api: 'aiKeySub2api',
  gemini: 'aiKeyGemini',
  deepseek: 'aiKeyDeepseek',
  custom: 'aiKeyCustom',
};

export interface AIProviderChannelConfig {
  baseUrl: string;
  protocol: AIProtocol;
}

export interface AIModuleConfig {
  provider: AIProviderPreset;
  model: string;
}

export type AIProvidersMap = Record<AIProviderPreset, AIProviderChannelConfig>;
export type AIModulesMap = Record<AIModuleId, AIModuleConfig>;

export interface AITierMeta {
  id: AITier;
  shortLabel: string;
  name: string;
  desc: string;
  settingKey: 'aiModelFast' | 'aiModelStandard' | 'aiModelDeep' | 'aiModelFlagship';
}

export const AI_TIERS: AITierMeta[] = [
  {
    id: 'L1',
    shortLabel: 'L1 极速',
    name: 'L1 · 极速批量筛查',
    desc: '全天自动批量扫新闻、低成本快速打分',
    settingKey: 'aiModelFast',
  },
  {
    id: 'L2',
    shortLabel: 'L2 标准',
    name: 'L2 · 日常主力分析',
    desc: '单条新闻解读、日常盘面简报与追问（默认）',
    settingKey: 'aiModelStandard',
  },
  {
    id: 'L3',
    shortLabel: 'L3 深度',
    name: 'L3 · 深度盘面与财报',
    desc: '量价结构、多新闻交叉验证与预期差拆解',
    settingKey: 'aiModelDeep',
  },
  {
    id: 'L4',
    shortLabel: 'L4 旗舰',
    name: 'L4 · 重大事件顶级旗舰',
    desc: '财报日、重仓复盘与复杂宏观深度推演',
    settingKey: 'aiModelFlagship',
  },
];

export interface AIProviderMeta {
  id: AIProviderPreset;
  name: string;
  shortName: string;
  tagline: string;
  defaultBaseUrl: string;
  defaultModel: string;
  tierDefaults: {
    aiModelFast: string;
    aiModelStandard: string;
    aiModelDeep: string;
    aiModelFlagship: string;
    aiModelTranslator: string;
  };
  models: string[];
  needsProxyHint?: string;
}

export const AI_PROVIDER_PRESETS: Record<AIProviderPreset, AIProviderMeta> = {
  openai: {
    id: 'openai',
    name: 'OpenAI GPT',
    shortName: 'OpenAI',
    tagline: '英文美股财报与专业金融术语最稳健 · 四档分层清晰',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6.1-terra',
    tierDefaults: {
      aiModelFast: 'gpt-5.6-luna',
      aiModelStandard: 'gpt-6.1-terra',
      aiModelDeep: 'gpt-6.2-sol',
      aiModelFlagship: 'gpt-6-astra',
      aiModelTranslator: 'gpt-5.6-luna',
    },
    models: ['gpt-5.6-luna', 'gpt-4.1-mini', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6-astra'],
    needsProxyHint: '国内网络建议在「行情与代理」中开启本地 HTTP 代理',
  },
  sub2api: {
    id: 'sub2api',
    name: 'sub2api 网关',
    shortName: 'sub2api',
    tagline: '订阅转 API 网关 · 原生支持 Codex Responses / Antigravity (Claude & Gemini) / Chat',
    defaultBaseUrl: 'https://your-sub2api.example.com/v1',
    defaultModel: 'gpt-6.1-sol',
    tierDefaults: {
      aiModelFast: 'gpt-5.6-luna',
      aiModelStandard: 'gpt-6.1-sol',
      aiModelDeep: 'gpt-6.2-sol',
      aiModelFlagship: 'gpt-6-astra',
      aiModelTranslator: 'gpt-5.6-luna',
    },
    models: ['gpt-5.6-luna', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6.2-sol', 'gpt-6-astra'],
    needsProxyHint:
      '填入你的 sub2api 地址（如 https://sub2api.xxx/v1 或 https://sub2api.xxx/antigravity）；选「Antigravity」协议时自动按 Claude (/antigravity/v1/messages) 与 Gemini (/antigravity/v1beta) 路由',
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    tagline: '超长上下文 · 速度快 · 多新闻与长周期 K 线强',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-3.5-flash-lite',
    tierDefaults: {
      aiModelFast: 'gemini-3.5-flash-lite',
      aiModelStandard: 'gemini-3.5-flash-lite',
      aiModelDeep: 'gemini-3.5-flash',
      aiModelFlagship: 'gemini-3.1-pro-preview',
      aiModelTranslator: 'gemini-3.5-flash-lite',
    },
    models: ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.1-pro-preview'],
    needsProxyHint: '国内网络建议在「行情与代理」中开启本地 HTTP 代理',
  },
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    shortName: 'DeepSeek',
    tagline: '国内直连 · 中文金融表达强 · 极高性价比',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    tierDefaults: {
      aiModelFast: 'deepseek-chat',
      aiModelStandard: 'deepseek-chat',
      aiModelDeep: 'deepseek-reasoner',
      aiModelFlagship: 'deepseek-reasoner',
      aiModelTranslator: 'deepseek-chat',
    },
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  custom: {
    id: 'custom',
    name: '自定义 / Ollama',
    shortName: '自定义',
    tagline: '兼容任意 OpenAI 格式中转、Claude 代理或本地 Ollama',
    defaultBaseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:14b',
    tierDefaults: {
      aiModelFast: 'qwen2.5:7b',
      aiModelStandard: 'qwen2.5:14b',
      aiModelDeep: 'deepseek-r1:14b',
      aiModelFlagship: 'deepseek-r1:32b',
      aiModelTranslator: 'qwen2.5:7b',
    },
    models: ['qwen2.5:7b', 'qwen2.5:14b', 'deepseek-r1:14b', 'deepseek-r1:32b'],
  },
};

export const AI_PROVIDER_IDS: AIProviderPreset[] = [
  'openai',
  'sub2api',
  'gemini',
  'deepseek',
  'custom',
];

export function createDefaultAIProviders(): AIProvidersMap {
  return {
    openai: { baseUrl: AI_PROVIDER_PRESETS.openai.defaultBaseUrl, protocol: 'auto' },
    sub2api: { baseUrl: AI_PROVIDER_PRESETS.sub2api.defaultBaseUrl, protocol: 'auto' },
    gemini: { baseUrl: AI_PROVIDER_PRESETS.gemini.defaultBaseUrl, protocol: 'auto' },
    deepseek: { baseUrl: AI_PROVIDER_PRESETS.deepseek.defaultBaseUrl, protocol: 'auto' },
    custom: { baseUrl: AI_PROVIDER_PRESETS.custom.defaultBaseUrl, protocol: 'auto' },
  };
}

export const ANTIGRAVITY_TIER_DEFAULTS = {
  aiModelFast: 'gemini-2.5-flash',
  aiModelStandard: 'claude-sonnet-5-5-medium',
  aiModelDeep: 'claude-sonnet-5-5-high',
  aiModelFlagship: 'claude-opus-5-5-high',
  aiModelTranslator: 'gemini-2.5-flash',
};

export const ANTIGRAVITY_MODELS = [
  'gemini-2.5-flash',
  'gemini-3-flash',
  'claude-sonnet-5-5-low',
  'claude-sonnet-5-5-medium',
  'claude-sonnet-5-5-high',
  'claude-opus-5-5-medium',
  'claude-opus-5-5-high',
];

export function isAntigravityChannel(channel?: {
  baseUrl?: string;
  protocol?: AIProtocol;
}): boolean {
  if (!channel) return false;
  if (channel.protocol === 'antigravity') return true;
  return /\/antigravity(\/|$)/i.test(channel.baseUrl || '');
}

export function getPresetModelsForChannel(
  provider: AIProviderPreset,
  channel?: { baseUrl?: string; protocol?: AIProtocol }
): string[] {
  if (isAntigravityChannel(channel)) {
    return ANTIGRAVITY_MODELS;
  }
  return AI_PROVIDER_PRESETS[provider].models;
}

export function getTierDefaultsForChannel(
  provider: AIProviderPreset,
  channel?: { baseUrl?: string; protocol?: AIProtocol }
) {
  if (isAntigravityChannel(channel)) {
    return ANTIGRAVITY_TIER_DEFAULTS;
  }
  return AI_PROVIDER_PRESETS[provider].tierDefaults;
}

export function getDefaultModelForProviderModule(
  provider: AIProviderPreset,
  moduleId: AIModuleId,
  channel?: { baseUrl?: string; protocol?: AIProtocol }
): string {
  const td = getTierDefaultsForChannel(provider, channel);
  if (moduleId === 'L1') return td.aiModelFast;
  if (moduleId === 'L2') return td.aiModelStandard;
  if (moduleId === 'L3') return td.aiModelDeep;
  if (moduleId === 'L4') return td.aiModelFlagship;
  return td.aiModelTranslator;
}

export function createDefaultAIModules(provider: AIProviderPreset = 'openai'): AIModulesMap {
  return {
    L1: { provider, model: getDefaultModelForProviderModule(provider, 'L1') },
    L2: { provider, model: getDefaultModelForProviderModule(provider, 'L2') },
    L3: { provider, model: getDefaultModelForProviderModule(provider, 'L3') },
    L4: { provider, model: getDefaultModelForProviderModule(provider, 'L4') },
    translator: { provider, model: getDefaultModelForProviderModule(provider, 'translator') },
  };
}

export interface AppSettings {
  theme: ThemeMode;
  colorScheme: ColorScheme;
  showGrid: boolean;
  showPriceLine: boolean;
  crosshairMagnet: boolean;
  usProvider: USProvider;
  cryptoProvider: CryptoProvider;
  usRefreshSeconds: number; // 0 = manual only
  finnhubKey: string; // Never persisted in localStorage; encrypted per Google account on server
  proxyEnabled: boolean;
  proxyUrl: string; // Never persisted in localStorage; encrypted per Google account on server
  // AI Analysis config (Multi-Provider Pool + Per-Module Independent Routing)
  aiProvider: AIProviderPreset; // Currently focused provider in settings (also legacy fallback)
  aiProtocol: AIProtocol; // Legacy fallback
  aiBaseUrl: string; // Legacy fallback
  aiApiKey: string; // Never persisted in localStorage; encrypted per Google account on server
  aiModel: string; // Legacy fallback (synced with L2)
  aiModelFast: string; // Legacy mirror of L1
  aiModelStandard: string; // Legacy mirror of L2
  aiModelDeep: string; // Legacy mirror of L3
  aiModelFlagship: string; // Legacy mirror of L4
  aiModelTranslator: string; // Legacy mirror of translator
  aiProviders: AIProvidersMap; // Independent baseUrl & protocol per provider
  aiModules: AIModulesMap; // Independent provider & model per module (L1/L2/L3/L4/translator)
  aiReasoningInEnglish: boolean; // Default true: reason in English for max financial precision
  aiTranslateToZh: boolean; // Default true: translate final output to Chinese via translator model
  aiDefaultDeskTier: AITier; // Default tier when opening AI Desk Brief
  aiAutoAnalyzeNews: boolean;
  aiHighImpactThreshold: number; // 1-10
  // Jev config (System 1: TypeSafe AI ultra-fast typed screening)
  jevApiKey: string; // Never persisted in localStorage; encrypted per Google account on server
  jevEndpoint: string;
  jevModel: string;
  jevAutoScreenNews: boolean;
  jevHighImpactOnlyAlert: boolean;
  // Webhook Signal Push config (URL stored encrypted in server vault, never localStorage)
  webhookEnabled: boolean;
  webhookFormat: WebhookFormat;
  webhookChannel: string; // Optional ServerChan channel (e.g. "9")
  webhookMinImpact: number; // 1-10
  webhookSentimentFilter: WebhookSentimentFilter;
  webhookPushOnAINews: boolean;
  webhookPushOnJevSignal: boolean;
  webhookPushOnPriceAlert: boolean;
  // Persistent Watchlist customization (synced per Google account)
  watchlistCustomItems: Array<{ symbol: string; market: MarketType }>;
  watchlistRemovedKeys: string[];
  // Persistent Paper Trading Account (synced per Google account)
  paperAccount: PaperAccountState;
  // Persistent Chart Right-Click Price Alerts (monitored 7x24 on server!)
  priceAlerts: PriceAlert[];
  // Account-level Portfolio Risk Guardrails
  portfolioRisk: PortfolioRiskConfig;
  // 7x24 Crypto Derivatives Scanner Auto-Push
  cryptoScannerAutoPush: boolean;
  cryptoScannerMinScore: number; // 60-98, default 85
  cryptoScannerIntervalMin: number; // default 15
  // Live/Testnet Exchange Bridge preferences (API keys stored encrypted in server vault)
  exchangeId: ExchangeId;
  exchangeTestnet: boolean;
  exchangeMaxOrderUsd: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  colorScheme: 'green-up',
  showGrid: true,
  showPriceLine: true,
  crosshairMagnet: false,
  usProvider: 'sina',
  cryptoProvider: 'auto',
  usRefreshSeconds: 10,
  finnhubKey: '',
  proxyEnabled: false,
  proxyUrl: '',
  aiProvider: 'openai',
  aiProtocol: 'auto',
  aiBaseUrl: AI_PROVIDER_PRESETS.openai.defaultBaseUrl,
  aiApiKey: '',
  aiModel: AI_PROVIDER_PRESETS.openai.tierDefaults.aiModelStandard,
  ...AI_PROVIDER_PRESETS.openai.tierDefaults,
  aiProviders: createDefaultAIProviders(),
  aiModules: createDefaultAIModules('openai'),
  aiReasoningInEnglish: true,
  aiTranslateToZh: true,
  aiDefaultDeskTier: 'L2',
  aiAutoAnalyzeNews: false,
  aiHighImpactThreshold: 7,
  jevApiKey: '',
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
  watchlistCustomItems: [],
  watchlistRemovedKeys: [],
  paperAccount: DEFAULT_PAPER_ACCOUNT,
  priceAlerts: [],
  portfolioRisk: DEFAULT_PORTFOLIO_RISK,
  cryptoScannerAutoPush: false,
  cryptoScannerMinScore: 85,
  cryptoScannerIntervalMin: 15,
  exchangeId: 'bybit',
  exchangeTestnet: true,
  exchangeMaxOrderUsd: 100,
};

export interface ResolvedAIModuleEndpoint {
  moduleId: AIModuleId;
  provider: AIProviderPreset;
  providerName: string;
  providerShortName: string;
  baseUrl: string;
  protocol: AIProtocol;
  model: string;
}

export function resolveAIModuleEndpoint(
  settings: AppSettings,
  moduleId: AIModuleId
): ResolvedAIModuleEndpoint {
  const mod = settings.aiModules?.[moduleId];
  const provider: AIProviderPreset =
    mod?.provider && AI_PROVIDER_PRESETS[mod.provider]
      ? mod.provider
      : settings.aiProvider || 'openai';
  const preset = AI_PROVIDER_PRESETS[provider];
  const channel = settings.aiProviders?.[provider];
  const baseUrl = (
    channel?.baseUrl ||
    (provider === settings.aiProvider ? settings.aiBaseUrl : '') ||
    preset.defaultBaseUrl
  ).trim();
  const protocol: AIProtocol =
    channel?.protocol ||
    (provider === settings.aiProvider ? settings.aiProtocol : 'auto') ||
    'auto';

  let fallbackModel = '';
  if (moduleId === 'L1') fallbackModel = settings.aiModelFast;
  else if (moduleId === 'L2') fallbackModel = settings.aiModelStandard || settings.aiModel;
  else if (moduleId === 'L3') fallbackModel = settings.aiModelDeep;
  else if (moduleId === 'L4') fallbackModel = settings.aiModelFlagship;
  else fallbackModel = settings.aiModelTranslator || settings.aiModelFast;

  const model = (
    mod?.model ||
    fallbackModel ||
    getDefaultModelForProviderModule(provider, moduleId, { baseUrl, protocol })
  ).trim();

  return {
    moduleId,
    provider,
    providerName: preset.name,
    providerShortName: preset.shortName,
    baseUrl,
    protocol,
    model,
  };
}

export function getModelForTier(settings: AppSettings, tier: AITier): string {
  return resolveAIModuleEndpoint(settings, tier).model;
}

export function isProviderKeyConfigured(
  provider: AIProviderPreset,
  secretStatus: {
    aiApiKey?: { configured: boolean };
    aiKeyOpenai?: { configured: boolean };
    aiKeySub2api?: { configured: boolean };
    aiKeyGemini?: { configured: boolean };
    aiKeyDeepseek?: { configured: boolean };
    aiKeyCustom?: { configured: boolean };
  },
  legacyProvider?: AIProviderPreset
): boolean {
  if (provider === 'custom') return true;
  const keyField = AI_PROVIDER_SECRET_MAP[provider];
  if (secretStatus[keyField]?.configured) return true;
  if (legacyProvider && provider === legacyProvider && secretStatus.aiApiKey?.configured) {
    return true;
  }
  return false;
}

export function isAIModuleConfigured(
  settings: AppSettings,
  secretStatus: {
    aiApiKey?: { configured: boolean };
    aiKeyOpenai?: { configured: boolean };
    aiKeySub2api?: { configured: boolean };
    aiKeyGemini?: { configured: boolean };
    aiKeyDeepseek?: { configured: boolean };
    aiKeyCustom?: { configured: boolean };
  },
  moduleId: AIModuleId
): boolean {
  const ep = resolveAIModuleEndpoint(settings, moduleId);
  if (!ep.baseUrl || !ep.model) return false;
  return isProviderKeyConfigured(ep.provider, secretStatus, settings.aiProvider);
}

export function normalizeLoadedSettings(rawPrefs?: Partial<AppSettings> | null): AppSettings {
  const base: AppSettings = {
    ...DEFAULT_SETTINGS,
    ...(rawPrefs || {}),
    finnhubKey: '',
    aiApiKey: '',
    jevApiKey: '',
    proxyUrl: '',
  };

  const legacyProvider: AIProviderPreset =
    base.aiProvider && AI_PROVIDER_PRESETS[base.aiProvider] ? base.aiProvider : 'openai';

  const providers = createDefaultAIProviders();
  if (base.aiBaseUrl) {
    providers[legacyProvider] = {
      baseUrl: base.aiBaseUrl.trim(),
      protocol: base.aiProtocol || 'auto',
    };
  }
  if (rawPrefs?.aiProviders) {
    for (const pid of AI_PROVIDER_IDS) {
      const saved = rawPrefs.aiProviders[pid];
      if (saved) {
        providers[pid] = {
          baseUrl: (saved.baseUrl || providers[pid].baseUrl).trim(),
          protocol: saved.protocol || providers[pid].protocol || 'auto',
        };
      }
    }
  }

  const modules: AIModulesMap = {
    L1: {
      provider: legacyProvider,
      model: (base.aiModelFast || getDefaultModelForProviderModule(legacyProvider, 'L1')).trim(),
    },
    L2: {
      provider: legacyProvider,
      model: (
        base.aiModelStandard ||
        base.aiModel ||
        getDefaultModelForProviderModule(legacyProvider, 'L2')
      ).trim(),
    },
    L3: {
      provider: legacyProvider,
      model: (base.aiModelDeep || getDefaultModelForProviderModule(legacyProvider, 'L3')).trim(),
    },
    L4: {
      provider: legacyProvider,
      model: (base.aiModelFlagship || getDefaultModelForProviderModule(legacyProvider, 'L4')).trim(),
    },
    translator: {
      provider: legacyProvider,
      model: (
        base.aiModelTranslator ||
        base.aiModelFast ||
        getDefaultModelForProviderModule(legacyProvider, 'translator')
      ).trim(),
    },
  };

  if (rawPrefs?.aiModules) {
    for (const slot of ['L1', 'L2', 'L3', 'L4', 'translator'] as AIModuleId[]) {
      const saved = rawPrefs.aiModules[slot];
      if (saved) {
        const p =
          saved.provider && AI_PROVIDER_PRESETS[saved.provider]
            ? saved.provider
            : modules[slot].provider;
        modules[slot] = {
          provider: p,
          model: (saved.model || getDefaultModelForProviderModule(p, slot)).trim(),
        };
      }
    }
  }

  return {
    ...base,
    aiProvider: legacyProvider,
    aiProviders: providers,
    aiModules: modules,
  };
}

const THEME_CACHE_KEY = 'opentape_ui_theme_v2';
const LEGACY_KEYS = ['chartpulse_settings_v1', 'chartpulse_finnhub_key'];

export function loadLocalThemeHint(): Pick<AppSettings, 'theme' | 'colorScheme'> {
  try {
    for (const k of LEGACY_KEYS) window.localStorage.removeItem(k);
    const raw = window.localStorage.getItem(THEME_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        theme: parsed.theme === 'light' ? 'light' : 'dark',
        colorScheme: parsed.colorScheme === 'red-up' ? 'red-up' : 'green-up',
      };
    }
  } catch {
    // ignore
  }
  return { theme: 'dark', colorScheme: 'green-up' };
}

export function saveLocalThemeHint(theme: ThemeMode, colorScheme: ColorScheme): void {
  try {
    window.localStorage.setItem(THEME_CACHE_KEY, JSON.stringify({ theme, colorScheme }));
  } catch {
    // ignore
  }
}

export function extractNonSecretPreferences(settings: AppSettings): Partial<AppSettings> {
  const { finnhubKey: _a, aiApiKey: _b, jevApiKey: _c, proxyUrl: _d, ...prefs } = settings;
  return prefs;
}

export interface ProxyProbeItem {
  ok: boolean;
  ms: number;
  error?: string;
}

export interface ProxyTestResult {
  sina: ProxyProbeItem;
  yahoo: ProxyProbeItem;
  binance: ProxyProbeItem;
  okx?: ProxyProbeItem;
  gate?: ProxyProbeItem;
  bybit?: ProxyProbeItem;
}

export async function testProxyConnectivity(
  enabled: boolean,
  url: string
): Promise<ProxyTestResult> {
  const res = await fetch('/api/proxy/test', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled, url }),
  });
  if (!res.ok) {
    throw new Error(`测试接口返回 HTTP ${res.status}`);
  }
  return res.json();
}
