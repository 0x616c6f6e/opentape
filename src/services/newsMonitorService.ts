import { MarketType } from '../types/market';

export interface NewsTarget {
  symbol: string;
  market: MarketType;
}

export type NewsSentiment = 'bullish' | 'bearish' | 'event' | 'neutral';

export interface NewsArticle {
  id: string;
  symbol: string; // Ticker or 'MARKET'
  market: MarketType;
  title: string;
  summary: string;
  source: string;
  url: string;
  publishedAt: number; // Unix seconds
  lang: 'zh' | 'en';
  sentiment: NewsSentiment;
  matchedKeywords: string[];
  isNew?: boolean;
}

export interface NewsMonitorConfig {
  enabled: boolean;
  followActiveSymbol: boolean;
  targets: NewsTarget[];
  keywords: string[];
  onlyKeywordMatches: boolean;
  includeCnMacro: boolean;
  intervalSeconds: number;
  soundAlert: boolean;
  desktopNotify: boolean;
}

export const DEFAULT_NEWS_CONFIG: NewsMonitorConfig = {
  enabled: true,
  followActiveSymbol: true,
  targets: [
    { symbol: 'NVDA', market: 'us' },
    { symbol: 'AAPL', market: 'us' },
    { symbol: 'TSLA', market: 'us' },
    { symbol: 'BTCUSDT', market: 'crypto' },
  ],
  keywords: ['AI', 'earnings', 'Fed', 'ETF', '财报', '降息'],
  onlyKeywordMatches: false,
  includeCnMacro: false,
  intervalSeconds: 60,
  soundAlert: true,
  desktopNotify: false,
};

const STORAGE_KEY = 'chartpulse_news_monitor_v1';

export function loadNewsConfig(): NewsMonitorConfig {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return { ...DEFAULT_NEWS_CONFIG, ...JSON.parse(raw) };
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_NEWS_CONFIG };
}

export function saveNewsConfig(cfg: NewsMonitorConfig): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

const BULLISH_RE =
  /\b(surge|surges|soar|soars|rally|rallies|beat|beats|record|upgrade|upgrades|outperform|buyback|breakout|approved|approval|partnership|raises guidance|bullish|jumps)\b|大涨|暴涨|飙升|创新高|超预期|上调|回购|利好|突破|创纪录/i;

const BEARISH_RE =
  /\b(plunge|plunges|tumble|tumbles|slump|crash|miss|misses|downgrade|downgrades|lawsuit|probe|investigation|recall|layoff|layoffs|hack|hacked|ban|cuts guidance|warns|warning|bearish|drops|sell rating)\b|大跌|暴跌|重挫|不及预期|下调|调查|诉讼|裁员|利空|召回|卖出评级|预警/i;

const EVENT_RE =
  /\b(earnings|fomc|fed|cpi|gdp|ipo|merger|acquisition|sec|etf|split|tariff|guidance|revenue|quarter|q1|q2|q3|q4)\b|财报|美联储|降息|加息|通胀|并购|拆股|关税|业绩|发布会/i;

export function classifySentiment(title: string, summary: string): NewsSentiment {
  const text = `${title} ${summary.slice(0, 160)}`;
  const isBull = BULLISH_RE.test(text);
  const isBear = BEARISH_RE.test(text);
  if (isBull && !isBear) return 'bullish';
  if (isBear && !isBull) return 'bearish';
  if (EVENT_RE.test(text)) return 'event';
  return 'neutral';
}

export function findMatchedKeywords(text: string, keywords: string[]): string[] {
  const lower = text.toLowerCase();
  const matched: string[] = [];
  for (const kw of keywords) {
    const clean = kw.trim();
    if (!clean) continue;
    if (lower.includes(clean.toLowerCase())) {
      matched.push(clean);
    }
  }
  return matched;
}

export async function collectNewsFromServer(
  targets: NewsTarget[],
  finnhubKey: string,
  includeCnMacro: boolean,
  keywords: string[]
): Promise<{ items: NewsArticle[]; sources: string[]; fetchedAt: number }> {
  const res = await fetch('/api/news/collect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targets, finnhubKey, includeCnMacro }),
  });

  if (!res.ok) {
    throw new Error(`新闻采集接口返回 HTTP ${res.status}`);
  }

  const data: {
    items: Array<Omit<NewsArticle, 'sentiment' | 'matchedKeywords'>>;
    sources: string[];
    fetchedAt: number;
  } = await res.json();

  const enriched: NewsArticle[] = (data.items ?? []).map((item) => {
    const hay = `${item.title} ${item.summary}`;
    return {
      ...item,
      sentiment: classifySentiment(item.title, item.summary),
      matchedKeywords: findMatchedKeywords(hay, keywords),
    };
  });

  return {
    items: enriched,
    sources: data.sources ?? [],
    fetchedAt: data.fetchedAt ?? Math.floor(Date.now() / 1000),
  };
}

export function playNewsAlertSound(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.08, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration);
    };

    playTone(880, now, 0.14);
    playTone(1174.66, now + 0.12, 0.22);
    window.setTimeout(() => ctx.close().catch(() => {}), 600);
  } catch {
    // Ignore autoplay restrictions
  }
}

export function sendDesktopNewsNotification(article: NewsArticle): void {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const tagLabel =
      article.sentiment === 'bullish'
        ? '[利好] '
        : article.sentiment === 'bearish'
        ? '[利空] '
        : article.sentiment === 'event'
        ? '[重点] '
        : '';
    const n = new Notification(`${tagLabel}${article.symbol} · ${article.source}`, {
      body: article.title,
      tag: article.id,
    });
    n.onclick = () => {
      window.open(article.url, '_blank', 'noopener,noreferrer');
      n.close();
    };
  } catch {
    // ignore
  }
}

export function formatRelativeTime(unixSec: number): string {
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000) - unixSec);
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}小时前`;
  const d = new Date(unixSec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
