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
    defaultModel: 'gemini-2.5-flash',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro'],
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
  finnhubKey: string;
  proxyEnabled: boolean;
  proxyUrl: string;
  // AI Analysis config (System 2: DeepSeek / Gemini / GPT)
  aiProvider: AIProviderPreset;
  aiBaseUrl: string;
  aiApiKey: string;
  aiModel: string;
  aiAutoAnalyzeNews: boolean;
  aiHighImpactThreshold: number; // 1-10
  // Jev config (System 1: TypeSafe AI ultra-fast typed screening)
  jevApiKey: string;
  jevEndpoint: string;
  jevModel: string;
  jevAutoScreenNews: boolean;
  jevHighImpactOnlyAlert: boolean;
}

const ENV_FINNHUB_KEY = (import.meta.env.VITE_FINNHUB_API_KEY ?? '').trim();

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  colorScheme: 'green-up',
  showGrid: true,
  showPriceLine: true,
  crosshairMagnet: false,
  usProvider: 'sina',
  usRefreshSeconds: 10,
  finnhubKey: ENV_FINNHUB_KEY,
  proxyEnabled: false,
  proxyUrl: 'http://127.0.0.1:7890',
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

const STORAGE_KEY = 'chartpulse_settings_v1';
const LEGACY_FINNHUB_KEY = 'chartpulse_finnhub_key';

export function loadSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const merged: AppSettings = { ...DEFAULT_SETTINGS, ...parsed };
      if (!merged.finnhubKey && ENV_FINNHUB_KEY) {
        merged.finnhubKey = ENV_FINNHUB_KEY;
      }
      return merged;
    }
    const legacyKey = window.localStorage.getItem(LEGACY_FINNHUB_KEY);
    if (legacyKey) {
      return { ...DEFAULT_SETTINGS, finnhubKey: legacyKey };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(settings: AppSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export async function syncProxyToServer(enabled: boolean, url: string): Promise<void> {
  try {
    await fetch('/api/settings/proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled, url }),
    });
  } catch {
    // ignore when running static preview without dev middleware
  }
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
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled, url }),
  });
  if (!res.ok) {
    throw new Error(`测试接口返回 HTTP ${res.status}`);
  }
  return res.json();
}
