import { SymbolInfo, TickerData } from '../types/market';
import { AppSettings } from '../types/settings';
import { NewsArticle } from './newsMonitorService';

export interface JevNewsScore {
  sentiment: 'bullish' | 'bearish' | 'neutral';
  sentimentConfidence: number; // 0-1
  impactScore10: number; // 1-10 normalized
  breakingProb: number; // 0-1 (Noul)
  ms: number;
  model: string;
}

export interface JevRegimeSignal {
  regime: 'strong_bull' | 'strong_bear' | 'range_bound' | 'high_volatility';
  label: string;
  confidence: number; // 0-1
  momentumScore10: number; // 1-10
  ms: number;
}

type JevConfig = Pick<AppSettings, 'jevApiKey' | 'jevEndpoint' | 'jevModel'>;

interface JevRawResponse {
  model?: string;
  ms?: number;
  answers?: Record<
    string,
    {
      type?: string;
      choice?: string;
      confidence?: number;
      probabilities?: Record<string, number>;
      score?: number;
      noul?: number;
    }
  >;
}

async function callJevSystemOne(
  state: unknown,
  questions: Record<string, unknown>,
  cfg: JevConfig
): Promise<JevRawResponse> {
  const res = await fetch('/api/jev/systemone', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      endpoint: cfg.jevEndpoint,
      apiKey: cfg.jevApiKey,
      model: cfg.jevModel,
      state,
      questions,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `Jev 请求失败 (HTTP ${res.status})`);
  }
  return data as JevRawResponse;
}

export async function testJevConnection(
  cfg: JevConfig
): Promise<{ ok: true; ms: number; model: string; prob: number }> {
  const res = await callJevSystemOne(
    'NVDA announces record quarterly revenue beating Wall Street consensus by 18% and raises next-quarter guidance.',
    {
      is_positive: {
        type: 'noul',
        instructions: 'Is this financial headline bullish for the company stock?',
      },
    },
    cfg
  );
  return {
    ok: true,
    ms: res.ms ?? 0,
    model: res.model ?? cfg.jevModel,
    prob: res.answers?.is_positive?.noul ?? 0,
  };
}

/**
 * Ultra-fast System-1 news screening via TypeSafe AI Jev:
 * Evaluates sentiment (Choice), impact magnitude (Score 1-5 -> 1-10), and breaking novelty (Noul) in one parallel pass.
 */
export async function screenNewsWithJev(
  article: NewsArticle,
  cfg: JevConfig
): Promise<JevNewsScore> {
  const state = {
    asset: article.symbol,
    market: article.market === 'us' ? 'US Equity' : 'Cryptocurrency',
    source: article.source,
    headline: article.title,
    summary: article.summary || '',
  };

  const questions = {
    sentiment: {
      type: 'choice',
      instructions: 'What is the directional market sentiment of this headline for the target asset?',
      criteria: {
        bullish: 'Clear positive catalyst: earnings beat, guidance raise, upgrade, major adoption, approval, buyback, strong inflow',
        bearish: 'Clear negative catalyst: earnings miss, guidance cut, downgrade, lawsuit, probe, hack, ban, recall, heavy outflow',
        neutral: 'General commentary, mixed signals, routine recap or no clear directional impact',
      },
    },
    impact: {
      type: 'score',
      instructions: 'How strong is the likely short-term price impact of this headline on the target asset?',
      criteria: [
        'Pure noise, clickbait or recycled opinion',
        'Minor mention or low-impact commentary',
        'Moderate update worth monitoring',
        'Significant fundamental, earnings, policy or liquidity catalyst',
        'Major breaking market-moving shock',
      ],
    },
    is_breaking: {
      type: 'noul',
      instructions: 'Is this a fresh concrete breaking event or official announcement rather than generic opinion or recap?',
    },
  };

  const res = await callJevSystemOne(state, questions, cfg);
  const ans = res.answers ?? {};

  const rawChoice = String(ans.sentiment?.choice ?? 'neutral').toLowerCase();
  const sentiment: 'bullish' | 'bearish' | 'neutral' =
    rawChoice === 'bullish' || rawChoice === 'bearish' ? rawChoice : 'neutral';
  const sentimentConfidence = Number(ans.sentiment?.confidence ?? 0.5);

  // Jev score for 5 criteria typically falls in [0, 4] or [1, 5]; normalize smoothly to [1, 10]
  const rawScore = Number(ans.impact?.score ?? 2);
  const normalized10 =
    rawScore <= 4.05
      ? Math.max(1, Math.min(10, Number(((rawScore / 4) * 9 + 1).toFixed(1))))
      : Math.max(1, Math.min(10, Number((rawScore * 2).toFixed(1))));

  const breakingProb = Math.max(0, Math.min(1, Number(ans.is_breaking?.noul ?? 0.5)));

  return {
    sentiment,
    sentimentConfidence,
    impactScore10: normalized10,
    breakingProb,
    ms: res.ms ?? 0,
    model: res.model ?? cfg.jevModel,
  };
}

const REGIME_LABELS: Record<JevRegimeSignal['regime'], string> = {
  strong_bull: '强势偏多',
  strong_bear: '弱势承压',
  high_volatility: '剧烈波动',
  range_bound: '温和震荡',
};

/**
 * System-1 Watchlist Regime Classification via Jev.
 */
export async function scanSymbolRegimeWithJev(
  info: SymbolInfo,
  ticker: TickerData,
  cfg: JevConfig
): Promise<JevRegimeSignal> {
  const rangeSpan = ticker.high24h - ticker.low24h;
  const rangePos = rangeSpan > 0 ? ((ticker.price - ticker.low24h) / rangeSpan) * 100 : 50;
  const amplitudePct = ticker.low24h > 0 ? (rangeSpan / ticker.low24h) * 100 : 0;

  const state = {
    symbol: info.displayCode,
    market: info.market === 'us' ? 'US Stock' : 'Crypto Spot',
    price: ticker.price,
    changePercent: Number(ticker.changePercent24h.toFixed(2)),
    intradayRangePositionPct: Number(rangePos.toFixed(1)),
    amplitudePct: Number(amplitudePct.toFixed(2)),
    turnoverUSD: Math.round(ticker.quoteVolume24h),
  };

  const questions = {
    regime: {
      type: 'choice',
      instructions: 'Classify the current intraday/24h market regime of this asset.',
      criteria: {
        strong_bull: 'Strong upward move and trading near upper range',
        strong_bear: 'Notable decline and trading near lower range',
        high_volatility: 'Wide intraday amplitude or sharp swings without clean direction',
        range_bound: 'Small price change and calm range-bound action',
      },
    },
    momentum: {
      type: 'score',
      instructions: 'Rate current trading attention / momentum intensity.',
      criteria: [
        'Very quiet',
        'Calm',
        'Active',
        'Strong momentum',
        'Extreme breakout or selloff',
      ],
    },
  };

  const res = await callJevSystemOne(state, questions, cfg);
  const ans = res.answers ?? {};
  const rawRegime = String(ans.regime?.choice ?? 'range_bound') as JevRegimeSignal['regime'];
  const regime: JevRegimeSignal['regime'] =
    rawRegime in REGIME_LABELS ? rawRegime : 'range_bound';

  const rawMom = Number(ans.momentum?.score ?? 2);
  const momentumScore10 =
    rawMom <= 4.05
      ? Math.max(1, Math.min(10, Number(((rawMom / 4) * 9 + 1).toFixed(1))))
      : Math.max(1, Math.min(10, Number((rawMom * 2).toFixed(1))));

  return {
    regime,
    label: REGIME_LABELS[regime],
    confidence: Number(ans.regime?.confidence ?? 0.5),
    momentumScore10,
    ms: res.ms ?? 0,
  };
}
