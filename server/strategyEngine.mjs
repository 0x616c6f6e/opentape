/**
 * Pure deterministic server-side quantitative strategy evaluator & paper-trading ledger helper.
 * Mirrors the frontend Quant Engine (MA Cross, RSI Reversion, Bollinger Bands, Donchian Breakout)
 * so backtest behavior matches 7x24 server execution 1:1.
 */

function calcSMA(candles, period) {
  if (candles.length < period) return new Map();
  const map = new Map();
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    sum += candles[i].close;
    if (i >= period) sum -= candles[i - period].close;
    if (i >= period - 1) map.set(candles[i].time, sum / period);
  }
  return map;
}

function calcEMA(candles, period) {
  if (candles.length < period) return new Map();
  const map = new Map();
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += candles[i].close;
  let ema = sum / period;
  map.set(candles[period - 1].time, ema);
  for (let i = period; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    map.set(candles[i].time, ema);
  }
  return map;
}

function calcRSI(candles, period = 14) {
  const map = new Map();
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
  const compute = (g, l) => (l === 0 ? 100 : 100 - 100 / (1 + g / l));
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

function calcBoll(candles, period = 20, mult = 2) {
  const upper = new Map();
  const middle = new Map();
  const lower = new Map();
  if (candles.length < period) return { upper, middle, lower };
  for (let i = period - 1; i < candles.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += candles[j].close;
    const mean = sum / period;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = candles[j].close - mean;
      sq += d * d;
    }
    const std = Math.sqrt(sq / period);
    const t = candles[i].time;
    middle.set(t, mean);
    upper.set(t, mean + mult * std);
    lower.set(t, mean - mult * std);
  }
  return { upper, middle, lower };
}

/**
 * Evaluates the latest completed/live bar of `candles` against `cfg`.
 * Returns signal ('buy' | 'sell' | 'hold'), barTime, closePrice, and human-readable reason.
 */
export function evaluateStrategyOnCandles(candles, cfg) {
  if (!Array.isArray(candles) || candles.length < 5) {
    return {
      signal: 'hold',
      barTime: 0,
      closePrice: 0,
      reason: 'K 线数量不足',
      indicatorsText: '',
    };
  }

  const lastIdx = candles.length - 1;
  const cur = candles[lastIdx];
  const prev = candles[lastIdx - 1];
  const strategyId = cfg?.strategyId || 'ma_cross';

  if (strategyId === 'ma_cross') {
    const fastP = Math.max(2, Math.round(Number(cfg.fastPeriod) || 7));
    const slowP = Math.max(fastP + 1, Math.round(Number(cfg.slowPeriod) || 25));
    const useEma = cfg.useEma !== false;
    const fastMap = useEma ? calcEMA(candles, fastP) : calcSMA(candles, fastP);
    const slowMap = useEma ? calcEMA(candles, slowP) : calcSMA(candles, slowP);
    const fPrev = fastMap.get(prev.time);
    const sPrev = slowMap.get(prev.time);
    const fCur = fastMap.get(cur.time);
    const sCur = slowMap.get(cur.time);
    const maType = useEma ? 'EMA' : 'SMA';

    if (
      fPrev === undefined ||
      sPrev === undefined ||
      fCur === undefined ||
      sCur === undefined
    ) {
      return {
        signal: 'hold',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `${maType}(${fastP}/${slowP}) 预热不足`,
        indicatorsText: '',
      };
    }

    const indicatorsText = `${maType}${fastP}=${fCur.toFixed(4)}, ${maType}${slowP}=${sCur.toFixed(4)}`;
    if (fPrev <= sPrev && fCur > sCur) {
      return {
        signal: 'buy',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `${maType}${fastP} 上穿 ${maType}${slowP}（金叉做多）`,
        indicatorsText,
      };
    }
    if (fPrev >= sPrev && fCur < sCur) {
      return {
        signal: 'sell',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `${maType}${fastP} 下穿 ${maType}${slowP}（死叉离场）`,
        indicatorsText,
      };
    }
    return {
      signal: 'hold',
      barTime: cur.time,
      closePrice: cur.close,
      reason: `观望 · ${fCur > sCur ? '多头排列中' : '空头排列中'}`,
      indicatorsText,
    };
  }

  if (strategyId === 'rsi_reversion') {
    const p = Math.max(2, Math.round(Number(cfg.rsiPeriod) || 14));
    const oversold = Number(cfg.rsiOversold) || 30;
    const overbought = Number(cfg.rsiOverbought) || 70;
    const rsi = calcRSI(candles, p);
    const rPrev = rsi.get(prev.time);
    const rCur = rsi.get(cur.time);
    if (rPrev === undefined || rCur === undefined) {
      return {
        signal: 'hold',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `RSI(${p}) 数据不足`,
        indicatorsText: '',
      };
    }
    const indicatorsText = `RSI(${p})=${rCur.toFixed(1)} (前值 ${rPrev.toFixed(1)})`;
    if (rPrev <= oversold && rCur > oversold) {
      return {
        signal: 'buy',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `RSI(${p}) 自超卖区上穿 ${oversold}（现 ${rCur.toFixed(1)}）`,
        indicatorsText,
      };
    }
    if (rPrev >= overbought && rCur < overbought) {
      return {
        signal: 'sell',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `RSI(${p}) 自超买区回落跌破 ${overbought}（现 ${rCur.toFixed(1)}）`,
        indicatorsText,
      };
    }
    return {
      signal: 'hold',
      barTime: cur.time,
      closePrice: cur.close,
      reason: `观望 · RSI(${p})=${rCur.toFixed(1)}`,
      indicatorsText,
    };
  }

  if (strategyId === 'boll_band') {
    const p = Math.max(5, Math.round(Number(cfg.bollPeriod) || 20));
    const std = Math.max(0.5, Number(cfg.bollStd) || 2);
    const mode = cfg.bollMode === 'breakout' ? 'breakout' : 'reversion';
    const boll = calcBoll(candles, p, std);
    const upPrev = boll.upper.get(prev.time);
    const lowPrev = boll.lower.get(prev.time);
    const upCur = boll.upper.get(cur.time);
    const midCur = boll.middle.get(cur.time);
    const lowCur = boll.lower.get(cur.time);
    if (
      upPrev === undefined ||
      lowPrev === undefined ||
      upCur === undefined ||
      midCur === undefined ||
      lowCur === undefined
    ) {
      return {
        signal: 'hold',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `BOLL(${p},${std}) 数据不足`,
        indicatorsText: '',
      };
    }
    const indicatorsText = `BOLL 上:${upCur.toFixed(3)} 中:${midCur.toFixed(3)} 下:${lowCur.toFixed(3)}`;
    if (mode === 'reversion') {
      if (prev.close <= lowPrev && cur.close > lowCur) {
        return {
          signal: 'buy',
          barTime: cur.time,
          closePrice: cur.close,
          reason: `价格自布林下轨反弹站回下轨之上`,
          indicatorsText,
        };
      }
      if (cur.close >= upCur) {
        return {
          signal: 'sell',
          barTime: cur.time,
          closePrice: cur.close,
          reason: `价格触及布林上轨（均值回归止盈）`,
          indicatorsText,
        };
      }
    } else {
      if (prev.close <= upPrev && cur.close > upCur) {
        return {
          signal: 'buy',
          barTime: cur.time,
          closePrice: cur.close,
          reason: `放量突破布林上轨（动量追击）`,
          indicatorsText,
        };
      }
      if (cur.close < midCur) {
        return {
          signal: 'sell',
          barTime: cur.time,
          closePrice: cur.close,
          reason: `跌破布林中轨（趋势离场）`,
          indicatorsText,
        };
      }
    }
    return {
      signal: 'hold',
      barTime: cur.time,
      closePrice: cur.close,
      reason: `观望 · 位于布林带通道内`,
      indicatorsText,
    };
  }

  // Donchian Channel Breakout
  const entryN = Math.max(3, Math.round(Number(cfg.donchianEntry) || 20));
  const exitN = Math.max(2, Math.round(Number(cfg.donchianExit) || 10));
  if (candles.length <= Math.max(entryN, exitN)) {
    return {
      signal: 'hold',
      barTime: cur.time,
      closePrice: cur.close,
      reason: `唐奇安通道(${entryN}/${exitN}) K线不足`,
      indicatorsText: '',
    };
  }
  let prevHigh = -Infinity;
  for (let j = lastIdx - entryN; j < lastIdx; j++) {
    if (candles[j].high > prevHigh) prevHigh = candles[j].high;
  }
  let prevLow = Infinity;
  for (let j = lastIdx - exitN; j < lastIdx; j++) {
    if (candles[j].low < prevLow) prevLow = candles[j].low;
  }
  const indicatorsText = `${entryN}高:${prevHigh.toFixed(4)}, ${exitN}低:${prevLow.toFixed(4)}`;
  if (cur.close > prevHigh) {
    return {
      signal: 'buy',
      barTime: cur.time,
      closePrice: cur.close,
      reason: `收盘突破近 ${entryN} 根 K 线新高`,
      indicatorsText,
    };
  }
  if (cur.close < prevLow) {
    return {
      signal: 'sell',
      barTime: cur.time,
      closePrice: cur.close,
      reason: `收盘跌破近 ${exitN} 根 K 线新低`,
      indicatorsText,
    };
  }
  return {
    signal: 'hold',
    barTime: cur.time,
    closePrice: cur.close,
    reason: `观望 · 通道区间震荡`,
    indicatorsText,
  };
}

export function normalizePaperAccount(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.cash !== 'number') {
    return {
      initialCapital: 100000,
      cash: 100000,
      realizedPnl: 0,
      totalFees: 0,
      positions: [],
      history: [],
    };
  }
  return {
    initialCapital: Number(raw.initialCapital) || 100000,
    cash: Number(raw.cash),
    realizedPnl: Number(raw.realizedPnl) || 0,
    totalFees: Number(raw.totalFees) || 0,
    positions: Array.isArray(raw.positions) ? [...raw.positions] : [],
    history: Array.isArray(raw.history) ? [...raw.history] : [],
  };
}

export function closePaperPositionOnAccount(account, posId, livePrice, feeBps = 10, reason = '7x24 自动平仓') {
  const acct = normalizePaperAccount(account);
  const target = acct.positions.find((p) => p.id === posId);
  if (!target || !Number.isFinite(livePrice) || livePrice <= 0) {
    return { account: acct, closed: null };
  }
  const feeRate = Math.max(0, Number(feeBps) || 10) / 10000;
  const costBasis = target.entryPrice * target.qty;
  const exitNotional = livePrice * target.qty;
  const fee = exitNotional * feeRate;
  const grossPnl =
    target.side === 'long'
      ? (livePrice - target.entryPrice) * target.qty
      : (target.entryPrice - livePrice) * target.qty;
  const netPnl = grossPnl - fee;
  const pnlPct = costBasis > 0 ? (netPnl / costBasis) * 100 : 0;

  const rec = {
    id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    symbol: target.symbol,
    market: target.market,
    action: target.side === 'long' ? 'close_long' : 'close_short',
    price: livePrice,
    qty: target.qty,
    notional: exitNotional,
    fee,
    pnl: netPnl,
    pnlPct,
    reason,
    timestamp: Date.now(),
  };

  const nextAccount = {
    ...acct,
    cash: acct.cash + costBasis + grossPnl - fee,
    realizedPnl: acct.realizedPnl + netPnl,
    totalFees: acct.totalFees + fee,
    positions: acct.positions.filter((p) => p.id !== posId),
    history: [rec, ...acct.history].slice(0, 150),
  };

  return { account: nextAccount, closed: { position: target, record: rec, pnl: netPnl, pnlPct } };
}

export function executeServerPaperSignal(account, params) {
  const { symbol, market, signal, price, strategyConfig, reason } = params;
  const acct = normalizePaperAccount(account);
  if (!Number.isFinite(price) || price <= 0 || signal === 'hold') {
    return { account: acct, actionSummary: '' };
  }

  const feeBps = Math.max(0, Number(strategyConfig?.feeBps) || 10);
  const feeRate = feeBps / 10000;
  const slPct = Math.max(0, Number(strategyConfig?.stopLossPct) || 0);
  const tpPct = Math.max(0, Number(strategyConfig?.takeProfitPct) || 0);
  const allowShort = Boolean(strategyConfig?.allowShort);
  const posPct = Math.min(50, Math.max(10, Number(strategyConfig?.positionPct) || 25));

  const existing = acct.positions.find((p) => p.symbol === symbol && p.market === market);

  if (signal === 'buy') {
    if (existing && existing.side === 'short') {
      const { account: closedAcct, closed } = closePaperPositionOnAccount(
        acct,
        existing.id,
        price,
        feeBps,
        `7×24 策略平空 (${reason})`
      );
      return {
        account: closedAcct,
        actionSummary: closed
          ? `模拟平空 ${symbol} @ ${price} (${closed.pnl >= 0 ? '+' : ''}${closed.pnlPct.toFixed(2)}%)`
          : '',
      };
    }
    if (!existing && acct.cash >= 100) {
      const budget = Math.min(acct.cash * (posPct / 100), acct.cash);
      const notional = budget / (1 + feeRate);
      const fee = notional * feeRate;
      const qty = notional / price;
      const pos = {
        id: `pp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol,
        market,
        side: 'long',
        qty,
        entryPrice: price,
        stopLoss: slPct > 0 ? price * (1 - slPct / 100) : undefined,
        takeProfit: tpPct > 0 ? price * (1 + tpPct / 100) : undefined,
        openedAt: Date.now(),
        source: 'strategy',
      };
      const rec = {
        id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol,
        market,
        action: 'open_long',
        price,
        qty,
        notional,
        fee,
        reason: `7×24 策略开多 (${reason})`,
        timestamp: Date.now(),
      };
      return {
        account: {
          ...acct,
          cash: acct.cash - (notional + fee),
          totalFees: acct.totalFees + fee,
          positions: [pos, ...acct.positions],
          history: [rec, ...acct.history].slice(0, 150),
        },
        actionSummary: `模拟开多 ${symbol} @ ${price} ($${notional.toFixed(0)})`,
      };
    }
  } else if (signal === 'sell') {
    if (existing && existing.side === 'long') {
      const { account: closedAcct, closed } = closePaperPositionOnAccount(
        acct,
        existing.id,
        price,
        feeBps,
        `7×24 策略平多 (${reason})`
      );
      return {
        account: closedAcct,
        actionSummary: closed
          ? `模拟平多 ${symbol} @ ${price} (${closed.pnl >= 0 ? '+' : ''}${closed.pnlPct.toFixed(2)}%)`
          : '',
      };
    }
    if (!existing && allowShort && acct.cash >= 100) {
      const budget = Math.min(acct.cash * (posPct / 100), acct.cash);
      const notional = budget / (1 + feeRate);
      const fee = notional * feeRate;
      const qty = notional / price;
      const pos = {
        id: `pp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol,
        market,
        side: 'short',
        qty,
        entryPrice: price,
        stopLoss: slPct > 0 ? price * (1 + slPct / 100) : undefined,
        takeProfit: tpPct > 0 ? price * (1 - tpPct / 100) : undefined,
        openedAt: Date.now(),
        source: 'strategy',
      };
      const rec = {
        id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol,
        market,
        action: 'open_short',
        price,
        qty,
        notional,
        fee,
        reason: `7×24 策略开空 (${reason})`,
        timestamp: Date.now(),
      };
      return {
        account: {
          ...acct,
          cash: acct.cash - (notional + fee),
          totalFees: acct.totalFees + fee,
          positions: [pos, ...acct.positions],
          history: [rec, ...acct.history].slice(0, 150),
        },
        actionSummary: `模拟开空 ${symbol} @ ${price} ($${notional.toFixed(0)})`,
      };
    }
  }

  return { account: acct, actionSummary: '' };
}
