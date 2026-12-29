import {
  Candle,
  formatPrice,
  formatVolume,
  getSymbolInfo,
  MarketType,
  TickerData,
  Timeframe,
} from '../types/market';
import {
  AIProviderPreset,
  AITier,
  AppSettings,
  resolveAIModuleEndpoint,
} from '../types/settings';
import { calculateBollingerBands, calculateEMA, calculateSMA } from './indicators';
import { NewsArticle } from './newsMonitorService';

export interface AIChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AINewsInsight {
  zhSummary: string;
  enSummary?: string;
  sentiment: 'bullish' | 'bearish' | 'neutral';
  impactScore: number; // 1-10
  novelty: string;
  reason: string;
  enReason?: string;
  tier: AITier;
  provider?: string;
  model: string;
  translatorProvider?: string;
  translatorModel?: string;
}

export interface AIChatResponse {
  content: string;
  reasoning?: string;
  model: string;
  ms: number;
}

export interface TieredAnalysisResult {
  content: string; // Final display text (ZH if translated, otherwise EN)
  englishContent?: string; // Original English reasoning when translated
  reasoning?: string;
  tier: AITier;
  reasoningProvider: string;
  reasoningModel: string;
  reasoningMs: number;
  translatorProvider?: string;
  translatorModel?: string;
  translatorMs?: number;
}

export async function callAIChat(
  messages: AIChatMessage[],
  config: {
    aiProvider?: AIProviderPreset;
    aiBaseUrl: string;
    aiApiKey?: string;
    aiModel: string;
    aiProtocol?: string;
  },
  temperature = 0.25
): Promise<AIChatResponse> {
  const res = await fetch('/api/ai/chat', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider: config.aiProvider,
      baseUrl: config.aiBaseUrl,
      apiKey: config.aiApiKey ?? '',
      model: config.aiModel,
      protocol: config.aiProtocol ?? 'auto',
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

export async function testAIConnection(config: {
  aiProvider?: AIProviderPreset;
  aiBaseUrl: string;
  aiApiKey?: string;
  aiModel: string;
  aiProtocol?: string;
}): Promise<{ ok: true; ms: number; model: string }> {
  const res = await callAIChat(
    [{ role: 'user', content: 'Reply with OK only.' }],
    config,
    0
  );
  return { ok: true, ms: res.ms, model: res.model };
}

export async function fetchAvailableAIModels(config: {
  aiProvider?: AIProviderPreset;
  aiBaseUrl: string;
  aiApiKey?: string;
  aiProtocol?: string;
}): Promise<string[]> {
  const res = await fetch('/api/ai/models', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider: config.aiProvider,
      baseUrl: config.aiBaseUrl,
      apiKey: config.aiApiKey,
      protocol: config.aiProtocol ?? 'auto',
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

const FINANCIAL_TRANSLATOR_SYSTEM_PROMPT = `You are a senior institutional financial translator (English to Simplified Chinese).
Translate the user's equity/crypto trading analysis into crisp, professional Simplified Chinese using standard financial desk terminology (e.g., 支撑位/阻力位, 均线多头/空头排列, 缩量回调, 放量突破, 布林带上/中/下轨, 预期差, 业绩指引).
Rules:
- Preserve ALL ticker symbols (NVDA, BTC/USDT, etc.), exact numbers, prices, percentages, timeframes, indicator codes (MA7/MA25/MA99/EMA20/BOLL), and Markdown structure verbatim.
- Do NOT add extra opinions, disclaimers, or commentary. Output ONLY the translated Chinese text.`;

export async function translateFinancialText(
  englishText: string,
  settings: AppSettings
): Promise<{ text: string; provider: string; model: string; ms: number }> {
  const translatorEp = resolveAIModuleEndpoint(settings, 'translator');

  const resp = await callAIChat(
    [
      { role: 'system', content: FINANCIAL_TRANSLATOR_SYSTEM_PROMPT },
      { role: 'user', content: englishText },
    ],
    {
      aiProvider: translatorEp.provider,
      aiBaseUrl: translatorEp.baseUrl,
      aiModel: translatorEp.model,
      aiProtocol: translatorEp.protocol,
    },
    0.1
  );

  return {
    text: resp.content.trim() || englishText,
    provider: translatorEp.providerShortName,
    model: resp.model,
    ms: resp.ms,
  };
}

/**
 * Two-stage News Analysis:
 * Stage 1: English institutional event-driven reasoning using the requested Tier's independent provider & model (L1 batch / L2 single).
 * Stage 2: Independent Translator module (can be a completely different provider, e.g., DeepSeek) converts summary & rationale into crisp Chinese.
 */
export async function analyzeNewsWithAI(
  article: NewsArticle,
  settings: AppSettings,
  tier: AITier = 'L2'
): Promise<AINewsInsight> {
  const tierEp = resolveAIModuleEndpoint(settings, tier);
  const useEnglishPipeline = settings.aiReasoningInEnglish;

  if (!useEnglishPipeline) {
    const zhSystem = `你是一名华尔街买方机构的事件驱动新闻分析师。请严格只输出一个 JSON 对象：
{
  "zhSummary": "一句话精准中文核心摘要（不超过40字）",
  "sentiment": "bullish 或 bearish 或 neutral",
  "impactScore": 1到10的整数,
  "novelty": "突发新事件 或 进展更新 或 观点评论",
  "reason": "一句简短影响逻辑（不超过50字）"
}`;
    const resp = await callAIChat(
      [
        { role: 'system', content: zhSystem },
        {
          role: 'user',
          content: `标的：${article.symbol} (${
            article.market === 'us' ? '美股' : article.market === 'cn' ? 'A股' : '加密货币'
          })\n来源：${article.source}\n标题：${article.title}\n摘要：${article.summary || '无'}`,
        },
      ],
      {
        aiProvider: tierEp.provider,
        aiBaseUrl: tierEp.baseUrl,
        aiModel: tierEp.model,
        aiProtocol: tierEp.protocol,
      },
      0.15
    );
    const parsed = extractJsonObject(resp.content);
    const sRaw = String(parsed.sentiment ?? 'neutral').toLowerCase();
    return {
      zhSummary: String(parsed.zhSummary ?? article.title).trim(),
      sentiment: sRaw === 'bullish' || sRaw === 'bearish' ? sRaw : 'neutral',
      impactScore: Math.max(1, Math.min(10, Math.round(Number(parsed.impactScore) || 5))),
      novelty: String(parsed.novelty ?? '进展更新').trim(),
      reason: String(parsed.reason ?? '').trim(),
      tier,
      provider: tierEp.providerShortName,
      model: resp.model,
    };
  }

  // Stage 1: Reason strictly in English using this tier's dedicated provider & model
  const enSystem = `You are a Wall Street buy-side event-driven analyst. Evaluate this news item strictly in English and return ONLY one valid JSON object with no extra prose:
{
  "summary": "Concise 1-sentence factual takeaway (max 25 words)",
  "sentiment": "bullish" | "bearish" | "neutral",
  "impactScore": integer 1-10 (1-3 noise/recap, 4-6 moderate watch, 7-8 material fundamental/flow catalyst, 9-10 major breaking shock),
  "novelty": "Breaking" | "Update" | "Opinion",
  "reason": "Concise market-impact rationale focusing on expectations vs reality, valuation, guidance, or liquidity (max 35 words)"
}`;

  const enUser = `Asset: ${article.symbol} (${
    article.market === 'us' ? 'US Equity' : article.market === 'cn' ? 'China A-Share' : 'Crypto Spot'
  })
Source: ${article.source}
Headline: ${article.title}
Summary: ${article.summary || 'N/A'}`;

  const stage1 = await callAIChat(
    [
      { role: 'system', content: enSystem },
      { role: 'user', content: enUser },
    ],
    {
      aiProvider: tierEp.provider,
      aiBaseUrl: tierEp.baseUrl,
      aiModel: tierEp.model,
      aiProtocol: tierEp.protocol,
    },
    0.15
  );

  const parsed = extractJsonObject(stage1.content);
  const sentimentRaw = String(parsed.sentiment ?? 'neutral').toLowerCase();
  const sentiment: 'bullish' | 'bearish' | 'neutral' =
    sentimentRaw === 'bullish' || sentimentRaw === 'bearish' ? sentimentRaw : 'neutral';
  const impactScore = Math.max(1, Math.min(10, Math.round(Number(parsed.impactScore) || 5)));
  const enSummary = String(parsed.summary ?? article.title).trim();
  const enReason = String(parsed.reason ?? '').trim();
  const enNovelty = String(parsed.novelty ?? 'Update').trim();

  const noveltyZhMap: Record<string, string> = {
    breaking: '突发新事件',
    update: '进展更新',
    opinion: '观点评论',
  };
  let zhSummary = enSummary;
  let zhReason = enReason;
  let novelty = noveltyZhMap[enNovelty.toLowerCase()] ?? enNovelty;
  let translatorModel: string | undefined;
  let translatorProvider: string | undefined;

  // Stage 2: Independent Translator module (EN -> ZH)
  if (settings.aiTranslateToZh) {
    try {
      const transEp = resolveAIModuleEndpoint(settings, 'translator');
      const transResp = await callAIChat(
        [
          {
            role: 'system',
            content:
              'You are a concise financial translator (EN -> Simplified Chinese). Return ONLY a valid JSON object: {"zhSummary":"...","zhReason":"..."}. Preserve tickers and numbers verbatim.',
          },
          {
            role: 'user',
            content: JSON.stringify({ summary: enSummary, reason: enReason }),
          },
        ],
        {
          aiProvider: transEp.provider,
          aiBaseUrl: transEp.baseUrl,
          aiModel: transEp.model,
          aiProtocol: transEp.protocol,
        },
        0.1
      );
      const tJson = extractJsonObject(transResp.content);
      zhSummary = String(tJson.zhSummary ?? enSummary).trim();
      zhReason = String(tJson.zhReason ?? enReason).trim();
      translatorModel = transResp.model;
      translatorProvider = transEp.providerShortName;
    } catch {
      // Fallback to English if translator fails transiently
    }
  }

  return {
    zhSummary,
    enSummary,
    sentiment,
    impactScore,
    novelty,
    reason: zhReason,
    enReason,
    tier,
    provider: tierEp.providerShortName,
    model: stage1.model,
    translatorProvider,
    translatorModel,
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
    return `Asset: ${info.displayCode} (${info.name}), no loaded candlestick data available.`;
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
      : 'No recent target-specific news headlines.';

  return `=== LIVE MARKET SNAPSHOT (FACTUAL DATA) ===
Asset: ${info.displayCode} (${info.name} | ${info.exchange} | ${
    market === 'us' ? 'US Equity' : market === 'cn' ? 'China A-Share' : 'Crypto Spot'
  })
Timeframe: ${timeframe.toUpperCase()}
Latest Close: ${formatPrice(last.close, p)}${
    ticker
      ? ` | Change: ${ticker.changePercent24h >= 0 ? '+' : ''}${ticker.changePercent24h.toFixed(
          2
        )}% | Session/24h Range: ${formatPrice(ticker.low24h, p)} - ${formatPrice(ticker.high24h, p)}`
      : ''
  }

=== REAL-TIME TECHNICAL INDICATORS ===
- MA7: ${lastVal(sma7)} | MA25: ${lastVal(sma25)} | MA99: ${lastVal(sma99)} | EMA20: ${lastVal(ema20)}
- BOLL(20,2): Upper ${lastVal(boll.upper)} | Mid ${lastVal(boll.middle)} | Lower ${lastVal(boll.lower)}
- 20-Bar Range: ${formatPrice(low20, p)} - ${formatPrice(high20, p)}
- 60-Bar Range: ${formatPrice(low60, p)} - ${formatPrice(high60, p)}
- Volume Ratio (5-bar avg / 20-bar avg): ${volRatio}x

=== LAST 15 CANDLES (UTC) ===
${recentBarsText}

=== RECENT TARGET NEWS ===
${newsText}`;
}

export function getDeskBriefSystemPrompt(tier: AITier, reasoningInEnglish: boolean): string {
  if (!reasoningInEnglish) {
    return `你是一名机构交易台多资产分析师（当前分析深度等级：${tier}）。请严格基于用户提供的真实行情与新闻数据（绝不编造价格），输出结构化的中文《盘面与事件简报》：
1. **趋势与均线结构**
2. **关键支撑位与阻力位**
3. **量价与异动信号**
4. **消息面催化剂与预期差**
5. **风控与关键观察位**（注明仅供参考，不构成投资建议）。`;
  }

  const depthDirective: Record<AITier, string> = {
    L1: 'Keep the brief ultra-concise (5 tight bullet points, under 180 words) for rapid screening.',
    L2: 'Provide a clean, well-structured standard trading desk brief (~280 words).',
    L3: 'Provide an in-depth institutional analysis cross-checking price structure, volume dynamics, MA/BOLL confluence, and news expectation gaps.',
    L4: 'Provide a flagship-level institutional trading memo with explicit Bull Case, Bear Case, Key Invalidation Levels, Catalyst Timeline, and Risk-Reward Scenarios.',
  };

  return `You are a senior multi-asset institutional Trading Desk strategist (Analysis Tier: ${tier}).
Strictly ground EVERY price, indicator, and catalyst in the factual market snapshot provided by the user—NEVER fabricate numbers.
Reason and write strictly in crisp institutional English. ${depthDirective[tier]}

Structure your brief into clearly numbered sections:
1. **Trend & MA/BOLL Structure**: Regime (uptrend / downtrend / range-bound) and exact price positioning vs MA7, MA25, MA99, EMA20, and Bollinger Bands.
2. **Key Support & Resistance Levels**: Concrete numeric levels anchored to the 20/60-bar highs/lows, MAs, and Bollinger Bands.
3. **Volume & Price-Action Signals**: Interpret the 5/20 volume ratio and last 15 candles (breakout, pullback, exhaustion, or divergence).
4. **News Catalysts & Expectation Gaps**: Synthesize material bullish/bearish drivers from the provided headlines (state explicitly if no material catalyst is present).
5. **Risk Management & Key Watch Levels**: Concrete confirmation/invalidation levels and primary downside/upside risks (include a brief note that this is analytical commentary, not financial advice).`;
}

/**
 * Runs a 2-stage AI Desk Brief or Follow-up turn:
 * Stage 1 -> Selected Tier model reasons in English (default)
 * Stage 2 -> Dedicated Translator model converts English output to Chinese (default)
 */
export async function runTieredDeskChat(params: {
  messages: AIChatMessage[];
  tier: AITier;
  settings: AppSettings;
  temperature?: number;
  onStage?: (stage: 'reasoning' | 'translating', displayModel: string) => void;
}): Promise<TieredAnalysisResult> {
  const { messages, tier, settings, temperature = 0.25, onStage } = params;
  const tierEp = resolveAIModuleEndpoint(settings, tier);

  onStage?.('reasoning', `${tierEp.providerShortName} · ${tierEp.model}`);
  const stage1 = await callAIChat(
    messages,
    {
      aiProvider: tierEp.provider,
      aiBaseUrl: tierEp.baseUrl,
      aiModel: tierEp.model,
      aiProtocol: tierEp.protocol,
    },
    temperature
  );

  if (settings.aiReasoningInEnglish && settings.aiTranslateToZh) {
    const transEp = resolveAIModuleEndpoint(settings, 'translator');
    onStage?.('translating', `${transEp.providerShortName} · ${transEp.model}`);
    try {
      const translated = await translateFinancialText(stage1.content, settings);
      return {
        content: translated.text,
        englishContent: stage1.content,
        reasoning: stage1.reasoning,
        tier,
        reasoningProvider: tierEp.providerShortName,
        reasoningModel: stage1.model,
        reasoningMs: stage1.ms,
        translatorProvider: translated.provider,
        translatorModel: translated.model,
        translatorMs: translated.ms,
      };
    } catch {
      // If translation fails, still deliver the English analysis gracefully
      return {
        content: stage1.content,
        reasoning: stage1.reasoning,
        tier,
        reasoningProvider: tierEp.providerShortName,
        reasoningModel: stage1.model,
        reasoningMs: stage1.ms,
      };
    }
  }

  return {
    content: stage1.content,
    reasoning: stage1.reasoning,
    tier,
    reasoningProvider: tierEp.providerShortName,
    reasoningModel: stage1.model,
    reasoningMs: stage1.ms,
  };
}
