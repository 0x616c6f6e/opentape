import { Candle, MarketType, Timeframe } from '../types/market';
import { calculateBollingerBands, calculateEMA, calculateSMA } from './indicators';

export type StrategyId =
  | 'ma_cross'
  | 'rsi_reversion'
  | 'boll_band'
  | 'donchian'
  | 'trend_pullback'
  | 'vol_squeeze';

export interface StrategyConfig {
  strategyId: StrategyId;
  // MA Cross
  fastPeriod: number;
  slowPeriod: number;
  useEma: boolean;
  // RSI Reversion
  rsiPeriod: number;
  rsiOversold: number;
  rsiOverbought: number;
  // Bollinger Bands
  bollPeriod: number;
  bollStd: number;
  bollMode: 'reversion' | 'breakout';
  // Donchian Channel
  donchianEntry: number;
  donchianExit: number;
  // Trend Pullback Sniper (EMA Pullback in Trend)
  pullbackFast?: number;
  pullbackSlow?: number;
  // Volatility Squeeze Breakout (BB inside Keltner Channel)
  squeezePeriod?: number;
  squeezeBbMult?: number;
  squeezeKcMult?: number;
  // Execution & Risk
  initialCapital: number;
  positionPct: number; // 10 - 100
  feeBps: number; // e.g. 10 = 0.10% per side
  slippageBps: number; // e.g. 5 = 0.05% per side
  stopLossPct: number; // 0 = disabled
  takeProfitPct: number; // 0 = disabled
  allowShort: boolean;
  // Pro Crypto Edge Filters & Dynamic Risk Management
  confirmClose?: boolean; // Server 7x24 evaluates closed bar to prevent wick repainting
  trendFilterPeriod?: number; // 0 = off, e.g. 50 / 100 / 200 EMA trend filter
  volumeFilterRatio?: number; // 0 = off, e.g. 1.5 = require vol >= 1.5x MA20
  useAtrStops?: boolean; // Use ATR(14) dynamic SL/TP instead of fixed %
  atrPeriod?: number; // default 14
  atrSlMult?: number; // default 2.0
  atrTpMult?: number; // default 4.0
  breakevenAt1R?: boolean; // Move SL to entry once unrealized >= 1R
  trailingStopPct?: number; // 0 = off, e.g. 2.5% trailing stop from peak
  riskPerTradePct?: number; // 0 = fixed positionPct, e.g. 1.5 = risk max 1.5% equity per trade
}

export const DEFAULT_STRATEGY_CONFIG: StrategyConfig = {
  strategyId: 'ma_cross',
  fastPeriod: 7,
  slowPeriod: 25,
  useEma: true,
  rsiPeriod: 14,
  rsiOversold: 30,
  rsiOverbought: 70,
  bollPeriod: 20,
  bollStd: 2,
  bollMode: 'reversion',
  donchianEntry: 20,
  donchianExit: 10,
  pullbackFast: 20,
  pullbackSlow: 60,
  squeezePeriod: 20,
  squeezeBbMult: 2,
  squeezeKcMult: 1.5,
  initialCapital: 10000,
  positionPct: 100,
  feeBps: 5,
  slippageBps: 5,
  stopLossPct: 3,
  takeProfitPct: 6,
  allowShort: false,
  confirmClose: true,
  trendFilterPeriod: 0,
  volumeFilterRatio: 0,
  useAtrStops: false,
  atrPeriod: 14,
  atrSlMult: 2,
  atrTpMult: 4,
  breakevenAt1R: false,
  trailingStopPct: 0,
  riskPerTradePct: 0,
};

export interface StrategyMeta {
  id: StrategyId;
  name: string;
  shortName: string;
  desc: string;
}

export const STRATEGY_LIST: StrategyMeta[] = [
  {
    id: 'ma_cross',
    name: '双均线趋势交叉 (MA/EMA Cross)',
    shortName: '双均线交叉',
    desc: '快线上穿慢线顺势做多，快线下穿慢线平仓（支持做空）',
  },
  {
    id: 'rsi_reversion',
    name: 'RSI 超买超卖回归',
    shortName: 'RSI 回归',
    desc: 'RSI 从超卖区拐头向上买入，进入超买区止盈离场',
  },
  {
    id: 'boll_band',
    name: '布林带回归 / 突破',
    shortName: '布林带策略',
    desc: '支持下轨反弹回归中上轨，或放量突破上轨顺势追击',
  },
  {
    id: 'donchian',
    name: '海龟唐奇安通道突破',
    shortName: '海龟突破',
    desc: '收盘突破 N 根 K 线新高入场，跌破 M 根 K 线新低离场',
  },
  {
    id: 'trend_pullback',
    name: '顺大势回踩狙击 (4H 推荐·双向)',
    shortName: '顺势回踩',
    desc: '不追高不抄底：多头趋势回踩快EMA收阳做多，空头趋势反弹触快EMA收阴做空（建议配4H+做空+ATR）',
  },
  {
    id: 'vol_squeeze',
    name: '波动率压缩爆发 (TTM Squeeze)',
    shortName: '压缩爆发',
    desc: '布林带收窄进入肯特纳通道蓄力后，首次放量突破中轨方向顺势入场，震荡期空仓防磨损',
  },
];

export interface ChartSignalMarker {
  time: number;
  position: 'belowBar' | 'aboveBar';
  shape: 'arrowUp' | 'arrowDown' | 'circle';
  color: string;
  text: string;
}

export interface BacktestTrade {
  id: string;
  side: 'long' | 'short';
  entryTime: number;
  entryPrice: number;
  exitTime: number;
  exitPrice: number;
  qty: number;
  pnl: number;
  pnlPct: number;
  fees: number;
  exitReason: 'signal' | 'stop_loss' | 'take_profit' | 'eod';
}

export interface EquityPoint {
  time: number;
  equity: number;
  drawdownPct: number;
}

export interface BacktestMetrics {
  initialCapital: number;
  finalEquity: number;
  netProfit: number;
  netProfitPct: number;
  buyHoldPct: number;
  winRate: number;
  profitFactor: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  totalFees: number;
  avgTradePct: number;
}

export interface WalkForwardSummary {
  splitTime: number;
  inSampleTrades: number;
  outOfSampleTrades: number;
  inSampleWinRate: number;
  outOfSampleWinRate: number;
  inSamplePnlPct: number;
  outOfSamplePnlPct: number;
  verdict: 'robust' | 'caution' | 'overfit' | 'insufficient';
  label: string;
}

export interface BacktestResult {
  metrics: BacktestMetrics;
  trades: BacktestTrade[];
  equityCurve: EquityPoint[];
  markers: ChartSignalMarker[];
  latestSignal: 'buy' | 'sell' | 'hold';
  walkForward?: WalkForwardSummary;
}

// Paper Trading Ledger Models (Persisted per Google Account)
export interface PaperPosition {
  id: string;
  symbol: string;
  market: MarketType;
  side: 'long' | 'short';
  qty: number;
  entryPrice: number;
  leverage?: number; // 1 = spot, >1 = leveraged contract
  marginUsed?: number; // initial margin locked (notional / leverage)
  liquidationPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  initialRisk?: number;
  breakevenAt1R?: boolean;
  breakevenMoved?: boolean;
  trailingStopPct?: number;
  highestPrice?: number;
  lowestPrice?: number;
  atrAtEntry?: number;
  openedAt: number;
  source: 'manual' | 'strategy';
}

export interface PaperTradeRecord {
  id: string;
  symbol: string;
  market: MarketType;
  action: 'open_long' | 'close_long' | 'open_short' | 'close_short';
  price: number;
  qty: number;
  notional: number;
  fee: number;
  pnl?: number;
  pnlPct?: number;
  reason: string;
  timestamp: number;
}

export interface PaperAccountState {
  initialCapital: number;
  cash: number;
  realizedPnl: number;
  totalFees: number;
  positions: PaperPosition[];
  history: PaperTradeRecord[];
}

export const DEFAULT_PAPER_ACCOUNT: PaperAccountState = {
  initialCapital: 100000,
  cash: 100000,
  realizedPnl: 0,
  totalFees: 0,
  positions: [],
  history: [],
};

export function calculateATR(candles: Candle[], period = 14): Map<number, number> {
  const map = new Map<number, number>();
  if (candles.length <= period) return map;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prevClose),
      Math.abs(cur.low - prevClose)
    );
    trs.push(tr);
  }
  if (trs.length < period) return map;
  let atr = trs.slice(0, period).reduce((s, v) => s + v, 0) / period;
  map.set(candles[period].time, atr);
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    map.set(candles[i + 1].time, atr);
  }
  return map;
}

export function calculateRSI(candles: Candle[], period = 14): Map<number, number> {
  const map = new Map<number, number>();
  if (candles.length <= period) return map;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) avgGain += diff;
    else avgLoss += -diff;
  }
  avgGain /= period;
  avgLoss /= period;

  const compute = (g: number, l: number) => (l === 0 ? 100 : 100 - 100 / (1 + g / l));
  map.set(candles[period].time, compute(avgGain, avgLoss));

  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    map.set(candles[i].time, compute(avgGain, avgLoss));
  }
  return map;
}

function generateRawSignals(
  candles: Candle[],
  cfg: StrategyConfig
): Array<'buy' | 'sell' | 'hold'> {
  const n = candles.length;
  const signals: Array<'buy' | 'sell' | 'hold'> = new Array(n).fill('hold');
  if (n < 5) return signals;

  if (cfg.strategyId === 'ma_cross') {
    const fastP = Math.max(2, Math.round(cfg.fastPeriod));
    const slowP = Math.max(fastP + 1, Math.round(cfg.slowPeriod));
    const fastArr = cfg.useEma ? calculateEMA(candles, fastP) : calculateSMA(candles, fastP);
    const slowArr = cfg.useEma ? calculateEMA(candles, slowP) : calculateSMA(candles, slowP);
    const fastMap = new Map(fastArr.map((p) => [p.time, p.value]));
    const slowMap = new Map(slowArr.map((p) => [p.time, p.value]));

    for (let i = 1; i < n; i++) {
      const fPrev = fastMap.get(candles[i - 1].time);
      const sPrev = slowMap.get(candles[i - 1].time);
      const fCur = fastMap.get(candles[i].time);
      const sCur = slowMap.get(candles[i].time);
      if (
        fPrev === undefined ||
        sPrev === undefined ||
        fCur === undefined ||
        sCur === undefined
      ) {
        continue;
      }
      if (fPrev <= sPrev && fCur > sCur) signals[i] = 'buy';
      else if (fPrev >= sPrev && fCur < sCur) signals[i] = 'sell';
    }
    return signals;
  }

  if (cfg.strategyId === 'rsi_reversion') {
    const rsi = calculateRSI(candles, Math.max(2, Math.round(cfg.rsiPeriod)));
    for (let i = 1; i < n; i++) {
      const prev = rsi.get(candles[i - 1].time);
      const cur = rsi.get(candles[i].time);
      if (prev === undefined || cur === undefined) continue;
      if (prev <= cfg.rsiOversold && cur > cfg.rsiOversold) signals[i] = 'buy';
      else if (prev >= cfg.rsiOverbought && cur < cfg.rsiOverbought) signals[i] = 'sell';
    }
    return signals;
  }

  if (cfg.strategyId === 'boll_band') {
    const boll = calculateBollingerBands(
      candles,
      Math.max(5, Math.round(cfg.bollPeriod)),
      Math.max(0.5, cfg.bollStd)
    );
    const upMap = new Map(boll.upper.map((p) => [p.time, p.value]));
    const midMap = new Map(boll.middle.map((p) => [p.time, p.value]));
    const lowMap = new Map(boll.lower.map((p) => [p.time, p.value]));

    for (let i = 1; i < n; i++) {
      const cPrev = candles[i - 1];
      const cCur = candles[i];
      const upPrev = upMap.get(cPrev.time);
      const lowPrev = lowMap.get(cPrev.time);
      const upCur = upMap.get(cCur.time);
      const midCur = midMap.get(cCur.time);
      const lowCur = lowMap.get(cCur.time);
      if (
        upPrev === undefined ||
        lowPrev === undefined ||
        upCur === undefined ||
        midCur === undefined ||
        lowCur === undefined
      ) {
        continue;
      }
      if (cfg.bollMode === 'reversion') {
        if (cPrev.close <= lowPrev && cCur.close > lowCur) signals[i] = 'buy';
        else if (cCur.close >= upCur) signals[i] = 'sell';
      } else {
        if (cPrev.close <= upPrev && cCur.close > upCur) signals[i] = 'buy';
        else if (cCur.close < midCur) signals[i] = 'sell';
      }
    }
    return signals;
  }

  if (cfg.strategyId === 'trend_pullback') {
    const fastP = Math.max(5, Math.round(cfg.pullbackFast || 20));
    const slowP = Math.max(fastP + 5, Math.round(cfg.pullbackSlow || 60));
    const fastMap = new Map(calculateEMA(candles, fastP).map((p) => [p.time, p.value]));
    const slowMap = new Map(calculateEMA(candles, slowP).map((p) => [p.time, p.value]));
    for (let i = slowP + 1; i < n; i++) {
      const b = candles[i];
      const f = fastMap.get(b.time);
      const s = slowMap.get(b.time);
      if (f === undefined || s === undefined) continue;
      if (f > s && b.close > s && b.low <= f * 1.003 && b.close > f && b.close > b.open) {
        signals[i] = 'buy';
      } else if (f < s && b.close < s && b.high >= f * 0.997 && b.close < f && b.close < b.open) {
        signals[i] = 'sell';
      }
    }
    return signals;
  }

  if (cfg.strategyId === 'vol_squeeze') {
    const p = Math.max(10, Math.round(cfg.squeezePeriod || 20));
    const bbMult = Math.max(1, Number(cfg.squeezeBbMult) || 2);
    const kcMult = Math.max(0.5, Number(cfg.squeezeKcMult) || 1.5);
    const boll = calculateBollingerBands(candles, p, bbMult);
    const upMap = new Map(boll.upper.map((pt) => [pt.time, pt.value]));
    const midMap = new Map(boll.middle.map((pt) => [pt.time, pt.value]));
    const lowMap = new Map(boll.lower.map((pt) => [pt.time, pt.value]));
    const emaMap = new Map(calculateEMA(candles, p).map((pt) => [pt.time, pt.value]));
    const atrMap = calculateATR(candles, p);

    let wasSqueezed = false;
    for (let i = p + 1; i < n; i++) {
      const b = candles[i];
      const bbUp = upMap.get(b.time);
      const bbMid = midMap.get(b.time);
      const bbLo = lowMap.get(b.time);
      const ema = emaMap.get(b.time);
      const atr = atrMap.get(b.time);
      if (
        bbUp === undefined ||
        bbMid === undefined ||
        bbLo === undefined ||
        ema === undefined ||
        atr === undefined
      ) {
        continue;
      }
      const kcUp = ema + kcMult * atr;
      const kcLo = ema - kcMult * atr;
      const squeezed = bbUp < kcUp && bbLo > kcLo;
      if (squeezed) {
        wasSqueezed = true;
        continue;
      }
      if (wasSqueezed) {
        wasSqueezed = false;
        if (b.close > bbMid && b.close > candles[i - 1].close) signals[i] = 'buy';
        else if (b.close < bbMid && b.close < candles[i - 1].close) signals[i] = 'sell';
      }
    }
    return signals;
  }

  // Donchian Channel Breakout (Turtle Trading)
  const entryN = Math.max(3, Math.round(cfg.donchianEntry));
  const exitN = Math.max(2, Math.round(cfg.donchianExit));
  for (let i = Math.max(entryN, exitN); i < n; i++) {
    let prevHigh = -Infinity;
    for (let j = i - entryN; j < i; j++) {
      if (candles[j].high > prevHigh) prevHigh = candles[j].high;
    }
    let prevLow = Infinity;
    for (let j = i - exitN; j < i; j++) {
      if (candles[j].low < prevLow) prevLow = candles[j].low;
    }
    if (candles[i].close > prevHigh) signals[i] = 'buy';
    else if (candles[i].close < prevLow) signals[i] = 'sell';
  }
  return signals;
}

function barsPerYear(timeframe: Timeframe, market: MarketType): number {
  const tradingHoursPerDay = market === 'crypto' ? 24 : market === 'cn' ? 4 : 6.5;
  const tradingDaysPerYear = market === 'crypto' ? 365 : market === 'cn' ? 244 : 252;
  const map: Record<Timeframe, number> = {
    '1m': tradingDaysPerYear * tradingHoursPerDay * 60,
    '5m': tradingDaysPerYear * tradingHoursPerDay * 12,
    '15m': tradingDaysPerYear * tradingHoursPerDay * 4,
    '1h': tradingDaysPerYear * tradingHoursPerDay,
    '4h': (tradingDaysPerYear * tradingHoursPerDay) / 4,
    '1d': tradingDaysPerYear,
    '1w': 52,
  };
  return map[timeframe] || 252;
}

export function runBacktest(
  candles: Candle[],
  cfg: StrategyConfig,
  timeframe: Timeframe,
  market: MarketType,
  colors: { up: string; down: string } = { up: '#26a69a', down: '#ef5350' }
): BacktestResult {
  const initialCapital = Math.max(100, cfg.initialCapital || 10000);
  if (candles.length < 10) {
    return {
      metrics: {
        initialCapital,
        finalEquity: initialCapital,
        netProfit: 0,
        netProfitPct: 0,
        buyHoldPct: 0,
        winRate: 0,
        profitFactor: 0,
        maxDrawdownPct: 0,
        sharpeRatio: 0,
        totalTrades: 0,
        winningTrades: 0,
        losingTrades: 0,
        totalFees: 0,
        avgTradePct: 0,
      },
      trades: [],
      equityCurve: [],
      markers: [],
      latestSignal: 'hold',
    };
  }

  const signals = generateRawSignals(candles, cfg);
  const feeRate = Math.max(0, cfg.feeBps) / 10000;
  const slipRate = Math.max(0, cfg.slippageBps) / 10000;
  const posFrac = Math.min(1, Math.max(0.05, (cfg.positionPct || 100) / 100));
  const trendPeriod = Math.max(0, Math.round(Number(cfg.trendFilterPeriod) || 0));
  const trendMap =
    trendPeriod > 0
      ? new Map(calculateEMA(candles, trendPeriod).map((p) => [p.time, p.value]))
      : null;
  const volRatioReq = Math.max(0, Number(cfg.volumeFilterRatio) || 0);
  const atrPeriod = Math.max(2, Math.round(Number(cfg.atrPeriod) || 14));
  const atrMap = cfg.useAtrStops ? calculateATR(candles, atrPeriod) : null;
  const atrSlMult = Math.max(0.2, Number(cfg.atrSlMult) || 2);
  const atrTpMult = Math.max(0, Number(cfg.atrTpMult) || 4);
  const trailingPct = Math.max(0, Number(cfg.trailingStopPct) || 0);
  const breakevenAt1R = Boolean(cfg.breakevenAt1R);
  const riskPerTradePct = Math.max(0, Number(cfg.riskPerTradePct) || 0);

  let cash = initialCapital;
  type OpenPos = {
    side: 'long' | 'short';
    qty: number;
    entryPrice: number;
    entryTime: number;
    entryFee: number;
    marginUsed: number;
    stopLoss: number;
    takeProfit: number;
    initialRisk: number;
    breakevenMoved: boolean;
    highestPrice: number;
    lowestPrice: number;
  };
  const book: { pos: OpenPos | null } = { pos: null };

  const trades: BacktestTrade[] = [];
  const markers: ChartSignalMarker[] = [];
  const equityCurve: EquityPoint[] = [];
  const barReturns: number[] = [];

  let peakEquity = initialCapital;
  let maxDrawdownPct = 0;
  let totalFees = 0;
  let prevEquity = initialCapital;

  const closePosition = (
    exitPriceRaw: number,
    exitTime: number,
    reason: BacktestTrade['exitReason']
  ) => {
    const pos = book.pos;
    if (!pos) return;
    const execPrice =
      pos.side === 'long'
        ? exitPriceRaw * (1 - slipRate)
        : exitPriceRaw * (1 + slipRate);
    const exitNotional = execPrice * pos.qty;
    const exitFee = exitNotional * feeRate;
    const grossPnl =
      pos.side === 'long'
        ? (execPrice - pos.entryPrice) * pos.qty
        : (pos.entryPrice - execPrice) * pos.qty;
    const netPnl = grossPnl - pos.entryFee - exitFee;
    const pnlPct = pos.marginUsed > 0 ? (netPnl / pos.marginUsed) * 100 : 0;

    cash += pos.marginUsed + grossPnl - exitFee;
    totalFees += exitFee;

    trades.push({
      id: `bt_${trades.length + 1}_${exitTime}`,
      side: pos.side,
      entryTime: pos.entryTime,
      entryPrice: pos.entryPrice,
      exitTime,
      exitPrice: execPrice,
      qty: pos.qty,
      pnl: netPnl,
      pnlPct,
      fees: pos.entryFee + exitFee,
      exitReason: reason,
    });

    const reasonLabel =
      reason === 'stop_loss'
        ? pos.breakevenMoved
          ? '追踪/保本'
          : '止损'
        : reason === 'take_profit'
        ? '止盈'
        : reason === 'eod'
        ? '平仓'
        : pos.side === 'long'
        ? '卖'
        : '平空';

    markers.push({
      time: exitTime,
      position: pos.side === 'long' ? 'aboveBar' : 'belowBar',
      shape: pos.side === 'long' ? 'arrowDown' : 'arrowUp',
      color: reason === 'take_profit' || netPnl >= 0 ? colors.up : colors.down,
      text: `${reasonLabel} ${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(1)}%`,
    });

    book.pos = null;
  };

  const openPosition = (side: 'long' | 'short', rawPrice: number, time: number, barAtr?: number) => {
    const maxBudget = cash * posFrac;
    if (maxBudget <= 1 || rawPrice <= 0) return;
    const execPrice = side === 'long' ? rawPrice * (1 + slipRate) : rawPrice * (1 - slipRate);

    // Compute initial SL/TP (ATR dynamic or fixed %)
    let stopLoss = 0;
    let takeProfit = 0;
    if (cfg.useAtrStops && barAtr && barAtr > 0) {
      stopLoss = side === 'long' ? execPrice - barAtr * atrSlMult : execPrice + barAtr * atrSlMult;
      if (atrTpMult > 0) {
        takeProfit =
          side === 'long' ? execPrice + barAtr * atrTpMult : execPrice - barAtr * atrTpMult;
      }
    } else {
      if (cfg.stopLossPct > 0) {
        stopLoss =
          side === 'long'
            ? execPrice * (1 - cfg.stopLossPct / 100)
            : execPrice * (1 + cfg.stopLossPct / 100);
      }
      if (cfg.takeProfitPct > 0) {
        takeProfit =
          side === 'long'
            ? execPrice * (1 + cfg.takeProfitPct / 100)
            : execPrice * (1 - cfg.takeProfitPct / 100);
      }
    }
    if (stopLoss < 0) stopLoss = 0;
    const initialRisk = stopLoss > 0 ? Math.abs(execPrice - stopLoss) : 0;

    // Optional risk-per-trade position sizing (caps loss at riskPerTradePct of equity)
    let budget = maxBudget;
    if (riskPerTradePct > 0 && initialRisk > 0) {
      const riskUsd = cash * (riskPerTradePct / 100);
      const riskNotional = (riskUsd / initialRisk) * execPrice;
      budget = Math.min(maxBudget, Math.max(10, riskNotional * (1 + feeRate)));
    }

    // Reserve fee inside budget so cash never dips negative
    const notional = budget / (1 + feeRate);
    const entryFee = notional * feeRate;
    const qty = notional / execPrice;

    cash -= notional + entryFee;
    totalFees += entryFee;

    book.pos = {
      side,
      qty,
      entryPrice: execPrice,
      entryTime: time,
      entryFee,
      marginUsed: notional,
      stopLoss,
      takeProfit,
      initialRisk,
      breakevenMoved: false,
      highestPrice: execPrice,
      lowestPrice: execPrice,
    };

    markers.push({
      time,
      position: side === 'long' ? 'belowBar' : 'aboveBar',
      shape: side === 'long' ? 'arrowUp' : 'arrowDown',
      color: side === 'long' ? colors.up : '#f59e0b',
      text: side === 'long' ? '买' : '空',
    });
  };

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const sig = signals[i];

    // 1. Check intra-bar Stop Loss, Take Profit, 1R Breakeven & Trailing Stop if in a position
    if (book.pos) {
      const p = book.pos;
      if (p.side === 'long') {
        if (c.high > p.highestPrice) p.highestPrice = c.high;
        if (breakevenAt1R && !p.breakevenMoved && p.initialRisk > 0 && c.high >= p.entryPrice + p.initialRisk) {
          p.stopLoss = Math.max(p.stopLoss, p.entryPrice);
          p.breakevenMoved = true;
        }
        if (trailingPct > 0) {
          const trailSl = p.highestPrice * (1 - trailingPct / 100);
          if (trailSl > p.stopLoss) {
            p.stopLoss = trailSl;
            if (trailSl >= p.entryPrice) p.breakevenMoved = true;
          }
        }
        if (p.stopLoss > 0 && c.low <= p.stopLoss) {
          closePosition(p.stopLoss, c.time, 'stop_loss');
        } else if (p.takeProfit > 0 && c.high >= p.takeProfit) {
          closePosition(p.takeProfit, c.time, 'take_profit');
        }
      } else {
        if (c.low < p.lowestPrice) p.lowestPrice = c.low;
        if (breakevenAt1R && !p.breakevenMoved && p.initialRisk > 0 && c.low <= p.entryPrice - p.initialRisk) {
          p.stopLoss = p.stopLoss > 0 ? Math.min(p.stopLoss, p.entryPrice) : p.entryPrice;
          p.breakevenMoved = true;
        }
        if (trailingPct > 0) {
          const trailSl = p.lowestPrice * (1 + trailingPct / 100);
          if (p.stopLoss === 0 || trailSl < p.stopLoss) {
            p.stopLoss = trailSl;
            if (trailSl <= p.entryPrice) p.breakevenMoved = true;
          }
        }
        if (p.stopLoss > 0 && c.high >= p.stopLoss) {
          closePosition(p.stopLoss, c.time, 'stop_loss');
        } else if (p.takeProfit > 0 && c.low <= p.takeProfit) {
          closePosition(p.takeProfit, c.time, 'take_profit');
        }
      }
    }

    // Compute optional entry filters (EMA trend & Volume surge)
    const trendVal = trendMap?.get(c.time);
    let volOk = true;
    if (volRatioReq > 0 && i >= 20) {
      let volSum = 0;
      for (let j = i - 20; j < i; j++) volSum += candles[j].volume;
      const avgVol = volSum / 20;
      if (avgVol > 0 && c.volume < avgVol * volRatioReq) volOk = false;
    }
    const barAtr = atrMap?.get(c.time);

    // 2. Process strategy signal on bar close
    if (sig === 'buy') {
      if (book.pos && book.pos.side === 'short') {
        closePosition(c.close, c.time, 'signal');
      }
      const trendOk = trendVal === undefined || c.close >= trendVal;
      if (!book.pos && trendOk && volOk) {
        openPosition('long', c.close, c.time, barAtr);
      }
    } else if (sig === 'sell') {
      if (book.pos && book.pos.side === 'long') {
        closePosition(c.close, c.time, 'signal');
      }
      const trendOk = trendVal === undefined || c.close <= trendVal;
      if (!book.pos && cfg.allowShort && trendOk && volOk) {
        openPosition('short', c.close, c.time, barAtr);
      }
    }

    // 3. Mark-to-market equity
    let equity = cash;
    if (book.pos) {
      const p = book.pos;
      const unreal =
        p.side === 'long'
          ? (c.close - p.entryPrice) * p.qty
          : (p.entryPrice - c.close) * p.qty;
      equity += p.marginUsed + unreal;
    }

    if (equity > peakEquity) peakEquity = equity;
    const ddPct = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

    if (prevEquity > 0) {
      barReturns.push((equity - prevEquity) / prevEquity);
    }
    prevEquity = equity;
    equityCurve.push({ time: c.time, equity, drawdownPct: ddPct });
  }

  // Close open position at last bar close for clean realized reporting
  const lastCandle = candles[candles.length - 1];
  if (book.pos) {
    closePosition(lastCandle.close, lastCandle.time, 'eod');
    if (equityCurve.length > 0) {
      equityCurve[equityCurve.length - 1].equity = cash;
    }
  }

  const finalEquity = cash;
  const netProfit = finalEquity - initialCapital;
  const netProfitPct = (netProfit / initialCapital) * 100;
  const firstClose = candles[0].close;
  const buyHoldPct = firstClose > 0 ? ((lastCandle.close - firstClose) / firstClose) * 100 : 0;

  const winners = trades.filter((t) => t.pnl > 0);
  const losers = trades.filter((t) => t.pnl <= 0);
  const grossWin = winners.reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(losers.reduce((s, t) => s + t.pnl, 0));
  const winRate = trades.length > 0 ? (winners.length / trades.length) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99.9 : 0;
  const avgTradePct =
    trades.length > 0 ? trades.reduce((s, t) => s + t.pnlPct, 0) / trades.length : 0;

  let sharpeRatio = 0;
  if (barReturns.length > 2) {
    const mean = barReturns.reduce((s, r) => s + r, 0) / barReturns.length;
    const variance =
      barReturns.reduce((s, r) => s + (r - mean) * (r - mean), 0) / barReturns.length;
    const std = Math.sqrt(variance);
    if (std > 1e-9) {
      sharpeRatio = (mean / std) * Math.sqrt(barsPerYear(timeframe, market));
    }
  }

  // Lightweight Charts requires markers strictly sorted ascending by time
  markers.sort((a, b) => a.time - b.time);

  // 70/30 Walk-Forward Out-of-Sample Split to detect overfitting
  const splitIdx = Math.floor(candles.length * 0.7);
  const splitTime = candles[Math.min(candles.length - 1, Math.max(0, splitIdx))].time;
  const isTrades = trades.filter((t) => t.entryTime < splitTime);
  const oosTrades = trades.filter((t) => t.entryTime >= splitTime);
  const isWinRate =
    isTrades.length > 0 ? (isTrades.filter((t) => t.pnl > 0).length / isTrades.length) * 100 : 0;
  const oosWinRate =
    oosTrades.length > 0 ? (oosTrades.filter((t) => t.pnl > 0).length / oosTrades.length) * 100 : 0;
  const isPnlPct = (isTrades.reduce((s, t) => s + t.pnl, 0) / initialCapital) * 100;
  const oosPnlPct = (oosTrades.reduce((s, t) => s + t.pnl, 0) / initialCapital) * 100;

  let verdict: WalkForwardSummary['verdict'] = 'insufficient';
  let label = '样本不足';
  if (isTrades.length >= 2 && oosTrades.length >= 2) {
    if (oosPnlPct > 0 && (isPnlPct <= 0 || oosPnlPct >= isPnlPct * 0.15)) {
      verdict = 'robust';
      label = '样本外有效';
    } else if (oosPnlPct >= -1.5) {
      verdict = 'caution';
      label = '样本外衰减';
    } else {
      verdict = 'overfit';
      label = '过拟合风险';
    }
  }

  return {
    metrics: {
      initialCapital,
      finalEquity,
      netProfit,
      netProfitPct,
      buyHoldPct,
      winRate,
      profitFactor,
      maxDrawdownPct,
      sharpeRatio,
      totalTrades: trades.length,
      winningTrades: winners.length,
      losingTrades: losers.length,
      totalFees,
      avgTradePct,
    },
    trades: [...trades].reverse(), // Most recent first for table
    equityCurve,
    markers,
    latestSignal: signals[signals.length - 1] ?? 'hold',
    walkForward: {
      splitTime,
      inSampleTrades: isTrades.length,
      outOfSampleTrades: oosTrades.length,
      inSampleWinRate: isWinRate,
      outOfSampleWinRate: oosWinRate,
      inSamplePnlPct: isPnlPct,
      outOfSamplePnlPct: oosPnlPct,
      verdict,
      label,
    },
  };
}

export interface StrategyOptimizationCandidate {
  label: string;
  patch: Partial<StrategyConfig>;
  netProfitPct: number;
  outOfSamplePnlPct: number;
  winRate: number;
  profitFactor: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  totalTrades: number;
  verdict: WalkForwardSummary['verdict'];
  verdictLabel: string;
  compositeScore: number;
}

/**
 * Fast client-side Walk-Forward Grid Search optimizer.
 * Ranks parameter sets by Out-of-Sample performance + Sharpe - Drawdown penalty to prevent overfitting.
 */
export function optimizeStrategyParameters(
  candles: Candle[],
  baseCfg: StrategyConfig,
  timeframe: Timeframe,
  market: MarketType
): StrategyOptimizationCandidate[] {
  if (candles.length < 30) return [];

  const grid: Array<{ label: string; patch: Partial<StrategyConfig> }> = [];
  const trendOpts = [0, 50, 100];
  const riskOpts: Array<{ label: string; patch: Partial<StrategyConfig> }> = [
    { label: 'ATR2/4+保本', patch: { useAtrStops: true, atrSlMult: 2, atrTpMult: 4, breakevenAt1R: true } },
    { label: 'ATR1.5/3.5+追踪2%', patch: { useAtrStops: true, atrSlMult: 1.5, atrTpMult: 3.5, trailingStopPct: 2, breakevenAt1R: true } },
    { label: '固定3%/6%', patch: { useAtrStops: false, stopLossPct: 3, takeProfitPct: 6, breakevenAt1R: false, trailingStopPct: 0 } },
  ];

  if (baseCfg.strategyId === 'ma_cross') {
    const pairs = [
      [5, 18],
      [7, 25],
      [9, 26],
      [12, 34],
      [15, 50],
    ];
    for (const [fast, slow] of pairs) {
      for (const tfp of trendOpts) {
        for (const r of riskOpts) {
          grid.push({
            label: `EMA(${fast}/${slow})${tfp ? `·趋势${tfp}` : ''}·${r.label}`,
            patch: { fastPeriod: fast, slowPeriod: slow, useEma: true, trendFilterPeriod: tfp, ...r.patch },
          });
        }
      }
    }
  } else if (baseCfg.strategyId === 'rsi_reversion') {
    const sets = [
      [10, 25, 75],
      [14, 28, 72],
      [14, 30, 70],
      [14, 35, 68],
      [21, 32, 68],
    ];
    for (const [p, os, ob] of sets) {
      for (const tfp of trendOpts) {
        for (const r of riskOpts) {
          grid.push({
            label: `RSI(${p},${os}/${ob})${tfp ? `·趋势${tfp}` : ''}·${r.label}`,
            patch: { rsiPeriod: p, rsiOversold: os, rsiOverbought: ob, trendFilterPeriod: tfp, ...r.patch },
          });
        }
      }
    }
  } else if (baseCfg.strategyId === 'boll_band') {
    const sets: Array<[number, number, 'reversion' | 'breakout']> = [
      [20, 2, 'reversion'],
      [20, 2.5, 'reversion'],
      [16, 2, 'breakout'],
      [20, 2, 'breakout'],
      [25, 2, 'breakout'],
    ];
    for (const [p, std, mode] of sets) {
      for (const tfp of trendOpts) {
        for (const r of riskOpts) {
          grid.push({
            label: `BOLL(${p},${std},${mode === 'breakout' ? '突破' : '回归'})${tfp ? `·趋势${tfp}` : ''}·${r.label}`,
            patch: { bollPeriod: p, bollStd: std, bollMode: mode, trendFilterPeriod: tfp, ...r.patch },
          });
        }
      }
    }
  } else if (baseCfg.strategyId === 'trend_pullback') {
    const sets = [
      [15, 50],
      [20, 60],
      [20, 80],
      [25, 100],
    ];
    for (const [pf, ps] of sets) {
      for (const r of [
        { label: 'ATR1.8/3.6·双向', patch: { allowShort: true, useAtrStops: true, atrSlMult: 1.8, atrTpMult: 3.6, breakevenAt1R: false, trailingStopPct: 0 } },
        { label: 'ATR2/4+保本·双向', patch: { allowShort: true, useAtrStops: true, atrSlMult: 2, atrTpMult: 4, breakevenAt1R: true, trailingStopPct: 0 } },
        { label: 'ATR1.5/3+追踪2%·双向', patch: { allowShort: true, useAtrStops: true, atrSlMult: 1.5, atrTpMult: 3, breakevenAt1R: true, trailingStopPct: 2 } },
      ]) {
        grid.push({
          label: `回踩(${pf}/${ps})·${r.label}`,
          patch: { pullbackFast: pf, pullbackSlow: ps, trendFilterPeriod: 0, ...r.patch },
        });
      }
    }
  } else if (baseCfg.strategyId === 'vol_squeeze') {
    const sets = [
      [16, 2, 1.5],
      [20, 2, 1.5],
      [20, 2, 1.2],
      [24, 2, 1.5],
    ];
    for (const [sp, bm, km] of sets) {
      for (const r of riskOpts) {
        grid.push({
          label: `压缩(${sp},${bm}/${km})·双向·${r.label}`,
          patch: { squeezePeriod: sp, squeezeBbMult: bm, squeezeKcMult: km, allowShort: true, ...r.patch },
        });
      }
    }
  } else {
    const sets = [
      [12, 6],
      [16, 8],
      [20, 10],
      [28, 14],
      [40, 20],
    ];
    for (const [en, ex] of sets) {
      for (const tfp of trendOpts) {
        for (const r of riskOpts) {
          grid.push({
            label: `海龟(${en}/${ex})${tfp ? `·趋势${tfp}` : ''}·${r.label}`,
            patch: { donchianEntry: en, donchianExit: ex, trendFilterPeriod: tfp, ...r.patch },
          });
        }
      }
    }
  }

  const results: StrategyOptimizationCandidate[] = [];
  for (const item of grid) {
    const candidateCfg: StrategyConfig = { ...baseCfg, ...item.patch };
    const bt = runBacktest(candles, candidateCfg, timeframe, market);
    if (bt.metrics.totalTrades < 3) continue;
    const wf = bt.walkForward;
    const oosPct = wf?.outOfSamplePnlPct ?? 0;
    const verdict = wf?.verdict ?? 'insufficient';
    const verdictBonus =
      verdict === 'robust' ? 25 : verdict === 'caution' ? 5 : verdict === 'overfit' ? -20 : 0;
    const score =
      verdictBonus +
      oosPct * 1.6 +
      bt.metrics.netProfitPct * 0.6 +
      Math.max(-3, Math.min(5, bt.metrics.sharpeRatio)) * 4 -
      bt.metrics.maxDrawdownPct * 0.8;

    results.push({
      label: item.label,
      patch: item.patch,
      netProfitPct: bt.metrics.netProfitPct,
      outOfSamplePnlPct: oosPct,
      winRate: bt.metrics.winRate,
      profitFactor: bt.metrics.profitFactor,
      maxDrawdownPct: bt.metrics.maxDrawdownPct,
      sharpeRatio: bt.metrics.sharpeRatio,
      totalTrades: bt.metrics.totalTrades,
      verdict,
      verdictLabel: wf?.label ?? '样本不足',
      compositeScore: score,
    });
  }

  results.sort((a, b) => b.compositeScore - a.compositeScore);
  return results.slice(0, 6);
}
