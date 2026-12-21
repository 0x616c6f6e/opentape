import { ThemeMode } from './market';
import { USProvider } from '../services/usStockService';

export type ColorScheme = 'green-up' | 'red-up';
export type AIProviderPreset = 'deepseek' | 'gemini' | 'openai' | 'custom';

export interface AIProviderMeta {
  id: AIProviderPreset;
  name: string;
  tagline: string;
  defaultBaseUrl: string;
  defaultModel: string;
  models: string[];
  needsProxyHint?: string;
}

export const AI_PROVIDER_PRESETS: Record<AIProviderPreset, AIProviderMeta> = {
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    tagline: '国内直连 · 中文金融表达强 · 极高性价比',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    tagline: '超长上下文 · 速度快 · 多新闻与长周期 K 线强',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-3.5-flash-lite',
    models: ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.1-pro-preview'],
    needsProxyHint: '国内网络建议在「行情与代理」中开启本地 HTTP 代理',
  },
  openai: {
    id: 'openai',
    name: 'OpenAI GPT',
    tagline: '英文美股财报与专业金融术语稳健',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4o', 'o4-mini'],
    needsProxyHint: '国内网络建议在「行情与代理」中开启本地 HTTP 代理',
  },
  custom: {
    id: 'custom',
    name: '自定义 / Ollama',
    tagline: '兼容任意 OpenAI 格式中转、Claude 代理或本地 Ollama',
    defaultBaseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:14b',
    models: ['qwen2.5:14b', 'deepseek-r1:14b'],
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
  // AI Analysis config (System 2: DeepSeek / Gemini / GPT)
  aiProvider: AIProviderPreset;
  aiBaseUrl: string;
  aiApiKey: string; // Never persisted in localStorage; encrypted per Google account on server
  aiModel: string;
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
  aiProvider: 'deepseek',
  aiBaseUrl: AI_PROVIDER_PRESETS.deepseek.defaultBaseUrl,
  aiApiKey: '',
  aiModel: AI_PROVIDER_PRESETS.deepseek.defaultModel,
  aiAutoAnalyzeNews: false,
  aiHighImpactThreshold: 7,
  jevApiKey: '',
  jevEndpoint: 'https://api.typesafe.ai/v1/systemone',
  jevModel: 'jev-latest',
  jevAutoScreenNews: true,
  jevHighImpactOnlyAlert: false,
};

const THEME_CACHE_KEY = 'opentape_ui_theme_v2';
const LEGACY_KEYS = ['chartpulse_settings_v1', 'chartpulse_finnhub_key'];

export function loadLocalThemeHint(): Pick<AppSettings, 'theme' | 'colorScheme'> {
  // Clean up any legacy plaintext localStorage keys for security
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
