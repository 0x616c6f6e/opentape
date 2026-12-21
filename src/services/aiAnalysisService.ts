import {
  Candle,
  formatPrice,
  formatVolume,
  getSymbolInfo,
  MarketType,
  TickerData,
  Timeframe,
} from '../types/market';
import { AppSettings } from '../types/settings';
import { calculateBollingerBands, calculateEMA, calculateSMA } from './indicators';
import { NewsArticle } from './newsMonitorService';

export interface AIChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AINewsInsight {
  zhSummary: string;
  sentiment: 'bullish' | 'bearish' | 'neutral';
  impactScore: number; // 1-10
  novelty: string;
  reason: string;
  model?: string;
}

export interface AIChatResponse {
  content: string;
  reasoning?: string;
  model: string;
  ms: number;
}

export async function callAIChat(
  messages: AIChatMessage[],
  settings: Pick<AppSettings, 'aiBaseUrl' | 'aiApiKey' | 'aiModel'>,
  temperature = 0.25
): Promise<AIChatResponse> {
  const res = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseUrl: settings.aiBaseUrl,
      apiKey: settings.aiApiKey,
      model: settings.aiModel,
      messages,
      temperature,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `AI 请求失败 (HTTP ${res.status})`);
  }
  return data as AIChatResponse;
}

export async function testAIConnection(
  settings: Pick<AppSettings, 'aiBaseUrl' | 'aiApiKey' | 'aiModel'>
): Promise<{ ok: true; ms: number; model: string }> {
  const res = await callAIChat(
    [{ role: 'user', content: '只回复两个字母: OK' }],
    settings,
    0
  );
  return { ok: true, ms: res.ms, model: res.model };
}

export async function fetchAvailableAIModels(
  settings: Pick<AppSettings, 'aiBaseUrl' | 'aiApiKey'>
): Promise<string[]> {
  const res = await fetch('/api/ai/models', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseUrl: settings.aiBaseUrl,
      apiKey: settings.aiApiKey,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `拉取模型列表失败 (HTTP ${res.status})`);
  }
  return Array.isArray((data as { models?: string[] }).models)
    ? (data as { models: string[] }).models
    : [];
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('AI 未返回有效 JSON 结构');
  }
  return JSON.parse(cleaned.slice(start, end + 1));
}

export async function analyzeNewsWithAI(
  article: NewsArticle,
  settings: Pick<AppSettings, 'aiBaseUrl' | 'aiApiKey' | 'aiModel'>
): Promise<AINewsInsight> {
  const systemPrompt = `你是一名华尔街买方机构的事件驱动新闻分析师。请严格只输出一个 JSON 对象，不要输出任何额外文字或解释。
JSON 字段格式：
{
  "zhSummary": "一句话精准中文核心摘要（不超过40字）",
  "sentiment": "bullish 或 bearish 或 neutral",
  "impactScore": 1到10的整数（1-3为噪音/水文，4-6为一般关注，7-8为重要基本面/资金催化，9-10为重大突发冲击）,
  "novelty": "突发新事件 或 进展更新 或 观点评论",
  "reason": "一句简短影响逻辑（如预期差、估值、政策或基本面逻辑，不超过50字）"
}`;

  const userPrompt = `标的：${article.symbol} (${article.market === 'us' ? '美股' : '加密货币'})
来源：${article.source}
标题：${article.title}
摘要：${article.summary || '无'}`;

  const resp = await callAIChat(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    settings,
    0.15
  );

  const parsed = extractJsonObject(resp.content);
  const sentimentRaw = String(parsed.sentiment ?? 'neutral').toLowerCase();
  const sentiment: 'bullish' | 'bearish' | 'neutral' =
    sentimentRaw === 'bullish' || sentimentRaw === 'bearish' ? sentimentRaw : 'neutral';
  const score = Math.max(1, Math.min(10, Math.round(Number(parsed.impactScore) || 5)));

  return {
    zhSummary: String(parsed.zhSummary ?? article.title).trim(),
    sentiment,
    impactScore: score,
    novelty: String(parsed.novelty ?? '进展更新').trim(),
    reason: String(parsed.reason ?? '').trim(),
    model: resp.model,
  };
}

export function buildMarketContextSnapshot(params: {
  symbol: string;
  market: MarketType;
  timeframe: Timeframe;
  candles: Candle[];
  ticker?: TickerData;
  relatedNews: NewsArticle[];
}): string {
  const { symbol, market, timeframe, candles, ticker, relatedNews } = params;
  const info = getSymbolInfo(symbol, market);
  const p = info.pricePrecision;

  if (candles.length === 0) {
    return `标的：${info.displayCode}（${info.name}），当前暂无已加载 K 线数据。`;
  }

  const last = candles[candles.length - 1];
  const sma7 = calculateSMA(candles, 7);
  const sma25 = calculateSMA(candles, 25);
  const sma99 = calculateSMA(candles, 99);
  const ema20 = calculateEMA(candles, 20);
  const boll = calculateBollingerBands(candles, 20, 2);

  const lastVal = (arr: { value: number }[]) =>
    arr.length > 0 ? formatPrice(arr[arr.length - 1].value, p) : 'N/A';

  const recent20 = candles.slice(-20);
  const recent60 = candles.slice(-60);
  const high20 = Math.max(...recent20.map((c) => c.high));
  const low20 = Math.min(...recent20.map((c) => c.low));
  const high60 = Math.max(...recent60.map((c) => c.high));
  const low60 = Math.min(...recent60.map((c) => c.low));

  const avgVol20 = recent20.reduce((s, c) => s + c.volume, 0) / Math.max(1, recent20.length);
  const recent5 = candles.slice(-5);
  const avgVol5 = recent5.reduce((s, c) => s + c.volume, 0) / Math.max(1, recent5.length);
  const volRatio = avgVol20 > 0 ? (avgVol5 / avgVol20).toFixed(2) : 'N/A';

  const recentBarsText = candles
    .slice(-15)
    .map((c) => {
      const dt = new Date(c.time * 1000).toISOString().slice(5, 16).replace('T', ' ');
      return `${dt} | O:${formatPrice(c.open, p)} H:${formatPrice(c.high, p)} L:${formatPrice(
        c.low,
        p
      )} C:${formatPrice(c.close, p)} V:${formatVolume(c.volume)}`;
    })
    .join('\n');

  const newsText =
    relatedNews.length > 0
      ? relatedNews
          .slice(0, 8)
          .map((n, idx) => `${idx + 1}. [${n.source}] ${n.title}`)
          .join('\n')
      : '暂无近期目标新闻';

  return `=== 实时行情数据快照（真实数据） ===
标的：${info.displayCode} (${info.name} · ${info.exchange} · ${market === 'us' ? '美股' : '加密货币'})
周期：${timeframe.toUpperCase()}
最新收盘价：${formatPrice(last.close, p)}${
    ticker
      ? ` | 涨跌幅：${ticker.changePercent24h >= 0 ? '+' : ''}${ticker.changePercent24h.toFixed(
          2
        )}% | 日内/24h高低：${formatPrice(ticker.low24h, p)} ~ ${formatPrice(ticker.high24h, p)}`
      : ''
  }

=== 技术指标实时数值 ===
- MA7: ${lastVal(sma7)} | MA25: ${lastVal(sma25)} | MA99: ${lastVal(sma99)} | EMA20: ${lastVal(ema20)}
- BOLL(20,2): 上轨 ${lastVal(boll.upper)} | 中轨 ${lastVal(boll.middle)} | 下轨 ${lastVal(boll.lower)}
- 近20根区间：${formatPrice(low20, p)} ~ ${formatPrice(high20, p)}
- 近60根区间：${formatPrice(low60, p)} ~ ${formatPrice(high60, p)}
- 量能比（近5根均量 / 近20根均量）：${volRatio}x

=== 最近 15 根 K 线 (UTC) ===
${recentBarsText}

=== 近期相关目标新闻 ===
${newsText}`;
}

export const DESK_BRIEF_SYSTEM_PROMPT = `你是一名专业的机构交易台（Trading Desk）多资产分析师。用户会提供某个美股或加密货币的真实实时 K 线、技术指标数值和最新目标新闻。
请严格基于用户提供的真实数据（绝不编造价格或指标）输出一份精炼、结构化的中文《盘面与事件简报》：
1. **趋势与均线结构**：判断当前处于多头、空头还是震荡区间，说明价格与 MA7/25/99 及布林带的相对位置。
2. **关键价位参考**：基于近 20/60 根高低点和均线/布林轨，给出具体的关键支撑位与阻力位数字。
3. **量价与异动信号**：结合量能比和近期 K 线形态指出放量突破、缩量回调或背离迹象。
4. **消息面催化剂**：提炼相关新闻中最值得警惕的利好、利空或潜在预期差（如无实质新闻请明确说明）。
5. **风控与观察点**：给出需要重点观察的破位/站稳条件及风险提示（说明仅供参考，不构成投资建议）。
风格要求：专业、克制、条理清晰、直击重点，避免空话套话。`;
