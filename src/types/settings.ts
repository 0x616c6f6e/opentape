import { ThemeMode } from './market';
import { USProvider } from '../services/usStockService';

export type ColorScheme = 'green-up' | 'red-up';
export type AIProviderPreset = 'openai' | 'sub2api' | 'gemini' | 'deepseek' | 'custom';
export type AIProtocol = 'auto' | 'openai-chat' | 'openai-responses' | 'anthropic';
export type AITier = 'L1' | 'L2' | 'L3' | 'L4';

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
    tagline: '订阅转 API 网关 · 原生支持 Codex Responses / Chat / Claude',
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
    needsProxyHint: '填入你的 sub2api 地址（如 https://sub2api.xxx/v1），默认按 Codex wire_api="responses" 协议调用',
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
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

export interface AppSettings {
  theme: ThemeMode;
  colorScheme: ColorScheme;
  showGrid: boolean;
  showPriceLine: boolean;
  crosshairMagnet: boolean;
  usProvider: USProvider;
  usRefreshSeconds: number; // 0 = manual only
  finnhubKey: string; // Never persisted in localStorage; encrypted per Google account on server
  proxyEnabled: boolean;
  proxyUrl: string; // Never persisted in localStorage; encrypted per Google account on server
  // AI Analysis config (4-Tier Reasoning + Dedicated Translation Pipeline)
  aiProvider: AIProviderPreset;
  aiProtocol: AIProtocol;
  aiBaseUrl: string;
  aiApiKey: string; // Never persisted in localStorage; encrypted per Google account on server
  aiModel: string; // Legacy fallback (synced with aiModelStandard)
  aiModelFast: string; // L1
  aiModelStandard: string; // L2
  aiModelDeep: string; // L3
  aiModelFlagship: string; // L4
  aiModelTranslator: string; // Dedicated fast financial translator (EN -> ZH)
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
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  colorScheme: 'green-up',
  showGrid: true,
  showPriceLine: true,
  crosshairMagnet: false,
  usProvider: 'sina',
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
};

export function getModelForTier(settings: AppSettings, tier: AITier): string {
  const meta = AI_TIERS.find((t) => t.id === tier);
  const tierModel = meta ? settings[meta.settingKey] : '';
  return (tierModel || settings.aiModelStandard || settings.aiModel || '').trim();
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
