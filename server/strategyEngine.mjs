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

export function calcATR(candles, period = 14) {
  const map = new Map();
  if (!Array.isArray(candles) || candles.length <= period) return map;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prevClose = candles[i - 1].close;
    trs.push(
      Math.max(
        cur.high - cur.low,
        Math.abs(cur.high - prevClose),
        Math.abs(cur.low - prevClose)
      )
    );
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

export function calcLatestVolumeRatio(candles, evalIdx, lookback = 20) {
  if (!Array.isArray(candles) || evalIdx < lookback) return null;
  let sum = 0;
  for (let j = evalIdx - lookback; j < evalIdx; j++) {
    sum += Number(candles[j]?.volume) || 0;
  }
  const avg = sum / lookback;
  if (avg <= 0) return null;
  return (Number(candles[evalIdx]?.volume) || 0) / avg;
}

export function calcTrendSummary(candles, period = 50) {
  if (!Array.isArray(candles) || candles.length < period + 2) return null;
  const emaMap = calcEMA(candles, period);
  const last = candles[candles.length - 1];
  const emaVal = emaMap.get(last.time);
  if (emaVal === undefined) return null;
  const diffPct = emaVal > 0 ? ((last.close - emaVal) / emaVal) * 100 : 0;
  return {
    ema: emaVal,
    close: last.close,
    above: last.close >= emaVal,
    diffPct,
  };
}

/**
 * Evaluates the latest closed (or live if confirmClose=false) bar of `candles` against `cfg`.
 * Returns signal ('buy' | 'sell' | 'hold'), barTime, closePrice, atr, volumeRatio, and human-readable reason.
 */
export function evaluateStrategyOnCandles(candles, cfg) {
  if (!Array.isArray(candles) || candles.length < 6) {
    return {
      signal: 'hold',
      barTime: 0,
      closePrice: 0,
      atr: 0,
      volumeRatio: null,
      reason: 'K 线数量不足',
      indicatorsText: '',
    };
  }

  // Default confirmClose=true to avoid repainting false signals on live intra-bar wicks
  const confirmClose = cfg?.confirmClose !== false;
  const evalIdx = confirmClose ? candles.length - 2 : candles.length - 1;
  const evalCandles = confirmClose ? candles.slice(0, candles.length - 1) : candles;
  const lastIdx = evalCandles.length - 1;
  const cur = evalCandles[lastIdx];
  const prev = evalCandles[lastIdx - 1];
  const strategyId = cfg?.strategyId || 'ma_cross';

  const atrPeriod = Math.max(2, Math.round(Number(cfg?.atrPeriod) || 14));
  const atrMap = calcATR(evalCandles, atrPeriod);
  const atrVal = atrMap.get(cur.time) || 0;
  const volRatio = calcLatestVolumeRatio(evalCandles, lastIdx, 20);
  const trendPeriod = Math.max(0, Math.round(Number(cfg?.trendFilterPeriod) || 0));
  const trendEma = trendPeriod > 0 ? calcEMA(evalCandles, trendPeriod).get(cur.time) : undefined;
  const volRatioReq = Math.max(0, Number(cfg?.volumeFilterRatio) || 0);

  const finalize = (raw) => {
    const extraMeta = [
      atrVal > 0 ? `ATR(${atrPeriod})=${atrVal.toFixed(4)}` : '',
      volRatio !== null ? `量比=${volRatio.toFixed(2)}x` : '',
      trendEma !== undefined ? `EMA${trendPeriod}=${trendEma.toFixed(4)}` : '',
    ]
      .filter(Boolean)
      .join(', ');
    const indicatorsText = [raw.indicatorsText, extraMeta].filter(Boolean).join(' | ');

    let signal = raw.signal;
    let reason = raw.reason;
    if (signal === 'buy') {
      if (trendEma !== undefined && cur.close < trendEma) {
        signal = 'hold';
        reason = `过滤逆势做多（收盘低于 EMA${trendPeriod}）`;
      } else if (volRatioReq > 0 && volRatio !== null && volRatio < volRatioReq) {
        signal = 'hold';
        reason = `过滤缩量信号（量比 ${volRatio.toFixed(2)}x < ${volRatioReq}x）`;
      }
    } else if (signal === 'sell' && cfg?.allowShort) {
      // Note: closing an existing long is still handled by raw.exitLongSignal if needed,
      // while opening a counter-trend short is filtered by trend/volume.
      if (trendEma !== undefined && cur.close > trendEma) {
        reason = `${reason}（高于 EMA${trendPeriod}，仅平多不开空）`;
        return {
          ...raw,
          signal: 'sell',
          blockShortOpen: true,
          atr: atrVal,
          volumeRatio: volRatio,
          reason,
          indicatorsText,
        };
      }
    }
    return {
      ...raw,
      signal,
      atr: atrVal,
      volumeRatio: volRatio,
      reason: confirmClose && signal !== 'hold' ? `[收盘确认] ${reason}` : reason,
      indicatorsText,
    };
  };

  if (strategyId === 'ma_cross') {
    const fastP = Math.max(2, Math.round(Number(cfg.fastPeriod) || 7));
    const slowP = Math.max(fastP + 1, Math.round(Number(cfg.slowPeriod) || 25));
    const useEma = cfg.useEma !== false;
    const fastMap = useEma ? calcEMA(evalCandles, fastP) : calcSMA(evalCandles, fastP);
    const slowMap = useEma ? calcEMA(evalCandles, slowP) : calcSMA(evalCandles, slowP);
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
      return finalize({
        signal: 'hold',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `${maType}(${fastP}/${slowP}) 预热不足`,
        indicatorsText: '',
      });
    }

    const indicatorsText = `${maType}${fastP}=${fCur.toFixed(4)}, ${maType}${slowP}=${sCur.toFixed(4)}`;
    if (fPrev <= sPrev && fCur > sCur) {
      return finalize({
        signal: 'buy',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `${maType}${fastP} 上穿 ${maType}${slowP}（金叉做多）`,
        indicatorsText,
      });
    }
    if (fPrev >= sPrev && fCur < sCur) {
      return finalize({
        signal: 'sell',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `${maType}${fastP} 下穿 ${maType}${slowP}（死叉离场）`,
        indicatorsText,
      });
    }
    return finalize({
      signal: 'hold',
      barTime: cur.time,
      closePrice: cur.close,
      reason: `观望 · ${fCur > sCur ? '多头排列中' : '空头排列中'}`,
      indicatorsText,
    });
  }

  if (strategyId === 'rsi_reversion') {
    const p = Math.max(2, Math.round(Number(cfg.rsiPeriod) || 14));
    const oversold = Number(cfg.rsiOversold) || 30;
    const overbought = Number(cfg.rsiOverbought) || 70;
    const rsi = calcRSI(evalCandles, p);
    const rPrev = rsi.get(prev.time);
    const rCur = rsi.get(cur.time);
    if (rPrev === undefined || rCur === undefined) {
      return finalize({
        signal: 'hold',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `RSI(${p}) 数据不足`,
        indicatorsText: '',
      });
    }
    const indicatorsText = `RSI(${p})=${rCur.toFixed(1)} (前值 ${rPrev.toFixed(1)})`;
    if (rPrev <= oversold && rCur > oversold) {
      return finalize({
        signal: 'buy',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `RSI(${p}) 自超卖区上穿 ${oversold}（现 ${rCur.toFixed(1)}）`,
        indicatorsText,
      });
    }
    if (rPrev >= overbought && rCur < overbought) {
      return finalize({
        signal: 'sell',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `RSI(${p}) 自超买区回落跌破 ${overbought}（现 ${rCur.toFixed(1)}）`,
        indicatorsText,
      });
    }
    return finalize({
      signal: 'hold',
      barTime: cur.time,
      closePrice: cur.close,
      reason: `观望 · RSI(${p})=${rCur.toFixed(1)}`,
      indicatorsText,
    });
  }

  if (strategyId === 'boll_band') {
    const p = Math.max(5, Math.round(Number(cfg.bollPeriod) || 20));
    const std = Math.max(0.5, Number(cfg.bollStd) || 2);
    const mode = cfg.bollMode === 'breakout' ? 'breakout' : 'reversion';
    const boll = calcBoll(evalCandles, p, std);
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
      return finalize({
        signal: 'hold',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `BOLL(${p},${std}) 数据不足`,
        indicatorsText: '',
      });
    }
    const indicatorsText = `BOLL 上:${upCur.toFixed(3)} 中:${midCur.toFixed(3)} 下:${lowCur.toFixed(3)}`;
    if (mode === 'reversion') {
      if (prev.close <= lowPrev && cur.close > lowCur) {
        return finalize({
          signal: 'buy',
          barTime: cur.time,
          closePrice: cur.close,
          reason: `价格自布林下轨反弹站回下轨之上`,
          indicatorsText,
        });
      }
      if (cur.close >= upCur) {
        return finalize({
          signal: 'sell',
          barTime: cur.time,
          closePrice: cur.close,
          reason: `价格触及布林上轨（均值回归止盈）`,
          indicatorsText,
        });
      }
    } else {
      if (prev.close <= upPrev && cur.close > upCur) {
        return finalize({
          signal: 'buy',
          barTime: cur.time,
          closePrice: cur.close,
          reason: `放量突破布林上轨（动量追击）`,
          indicatorsText,
        });
      }
      if (cur.close < midCur) {
        return finalize({
          signal: 'sell',
          barTime: cur.time,
          closePrice: cur.close,
          reason: `跌破布林中轨（趋势离场）`,
          indicatorsText,
        });
      }
    }
    return finalize({
      signal: 'hold',
      barTime: cur.time,
      closePrice: cur.close,
      reason: `观望 · 位于布林带通道内`,
      indicatorsText,
    });
  }

  if (strategyId === 'trend_pullback') {
    const fastP = Math.max(5, Math.round(Number(cfg.pullbackFast) || 20));
    const slowP = Math.max(fastP + 5, Math.round(Number(cfg.pullbackSlow) || 60));
    const fastMap = calcEMA(evalCandles, fastP);
    const slowMap = calcEMA(evalCandles, slowP);
    const fCur = fastMap.get(cur.time);
    const sCur = slowMap.get(cur.time);
    if (fCur === undefined || sCur === undefined) {
      return finalize({
        signal: 'hold',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `顺势回踩(${fastP}/${slowP}) 数据不足`,
        indicatorsText: '',
      });
    }
    const indicatorsText = `EMA${fastP}=${fCur.toFixed(4)}, EMA${slowP}=${sCur.toFixed(4)}`;
    if (fCur > sCur && cur.close > sCur && cur.low <= fCur * 1.003 && cur.close > fCur && cur.close > cur.open) {
      return finalize({
        signal: 'buy',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `多头趋势回踩 EMA${fastP} 收阳（顺势低吸做多）`,
        indicatorsText,
      });
    }
    if (fCur < sCur && cur.close < sCur && cur.high >= fCur * 0.997 && cur.close < fCur && cur.close < cur.open) {
      return finalize({
        signal: 'sell',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `空头趋势反弹触 EMA${fastP} 收阴（顺势做空/平多）`,
        indicatorsText,
      });
    }
    return finalize({
      signal: 'hold',
      barTime: cur.time,
      closePrice: cur.close,
      reason: `观望 · 等待${fCur > sCur ? '多头回踩' : '空头反弹至'} EMA${fastP}`,
      indicatorsText,
    });
  }

  if (strategyId === 'vol_squeeze') {
    const p = Math.max(10, Math.round(Number(cfg.squeezePeriod) || 20));
    const bbMult = Math.max(1, Number(cfg.squeezeBbMult) || 2);
    const kcMult = Math.max(0.5, Number(cfg.squeezeKcMult) || 1.5);
    const boll = calcBoll(evalCandles, p, bbMult);
    const emaMap = calcEMA(evalCandles, p);
    const atrSqueeze = calcATR(evalCandles, p);
    if (evalCandles.length <= p + 2) {
      return finalize({
        signal: 'hold',
        barTime: cur.time,
        closePrice: cur.close,
        reason: `压缩爆发(${p}) 数据不足`,
        indicatorsText: '',
      });
    }
    const isSq = (t) => {
      const bbU = boll.upper.get(t);
      const bbL = boll.lower.get(t);
      const em = emaMap.get(t);
      const at = atrSqueeze.get(t);
      if (bbU === undefined || bbL === undefined || em === undefined || at === undefined) return false;
      return bbU < em + kcMult * at && bbL > em - kcMult * at;
    };
    const prevSq = isSq(prev.time);
    const curSq = isSq(cur.time);
    const midCur = boll.middle.get(cur.time);
    const indicatorsText = `Squeeze=${curSq ? '蓄力中' : prevSq ? '刚释放' : '常态'}, Mid=${(midCur || 0).toFixed(4)}`;
    if (prevSq && !curSq && midCur !== undefined) {
      if (cur.close > midCur && cur.close > prev.close) {
        return finalize({
          signal: 'buy',
          barTime: cur.time,
          closePrice: cur.close,
          reason: `波动率压缩释放，向上突破中轨做多`,
          indicatorsText,
        });
      }
      if (cur.close < midCur && cur.close < prev.close) {
        return finalize({
          signal: 'sell',
          barTime: cur.time,
          closePrice: cur.close,
          reason: `波动率压缩释放，向下跌破中轨做空/离场`,
          indicatorsText,
        });
      }
    }
    return finalize({
      signal: 'hold',
      barTime: cur.time,
      closePrice: cur.close,
      reason: curSq ? '波动率极度压缩蓄力中，等待突破方向' : '观望 · 非压缩爆发窗口',
      indicatorsText,
    });
  }

  // Donchian Channel Breakout
  const entryN = Math.max(3, Math.round(Number(cfg.donchianEntry) || 20));
  const exitN = Math.max(2, Math.round(Number(cfg.donchianExit) || 10));
  if (evalCandles.length <= Math.max(entryN, exitN)) {
    return finalize({
      signal: 'hold',
      barTime: cur.time,
      closePrice: cur.close,
      reason: `唐奇安通道(${entryN}/${exitN}) K线不足`,
      indicatorsText: '',
    });
  }
  let prevHigh = -Infinity;
  for (let j = lastIdx - entryN; j < lastIdx; j++) {
    if (evalCandles[j].high > prevHigh) prevHigh = evalCandles[j].high;
  }
  let prevLow = Infinity;
  for (let j = lastIdx - exitN; j < lastIdx; j++) {
    if (evalCandles[j].low < prevLow) prevLow = evalCandles[j].low;
  }
  const indicatorsText = `${entryN}高:${prevHigh.toFixed(4)}, ${exitN}低:${prevLow.toFixed(4)}`;
  if (cur.close > prevHigh) {
    return finalize({
      signal: 'buy',
      barTime: cur.time,
      closePrice: cur.close,
      reason: `收盘突破近 ${entryN} 根 K 线新高`,
      indicatorsText,
    });
  }
  if (cur.close < prevLow) {
    return finalize({
      signal: 'sell',
      barTime: cur.time,
      closePrice: cur.close,
      reason: `收盘跌破近 ${exitN} 根 K 线新低`,
      indicatorsText,
    });
  }
  return finalize({
    signal: 'hold',
    barTime: cur.time,
    closePrice: cur.close,
    reason: `观望 · 通道区间震荡`,
    indicatorsText,
  });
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
  const marginUsed = Number(target.marginUsed) > 0 ? Number(target.marginUsed) : costBasis;
  const exitNotional = livePrice * target.qty;
  const fee = exitNotional * feeRate;
  const grossPnl =
    target.side === 'long'
      ? (livePrice - target.entryPrice) * target.qty
      : (target.entryPrice - livePrice) * target.qty;
  const netPnl = Math.max(-marginUsed, grossPnl - fee);
  const pnlPct = marginUsed > 0 ? (netPnl / marginUsed) * 100 : 0;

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
    cash: acct.cash + Math.max(0, marginUsed + grossPnl - fee),
    realizedPnl: acct.realizedPnl + netPnl,
    totalFees: acct.totalFees + fee,
    positions: acct.positions.filter((p) => p.id !== posId),
    history: [rec, ...acct.history].slice(0, 150),
  };

  return { account: nextAccount, closed: { position: target, record: rec, pnl: netPnl, pnlPct } };
}

export function evaluatePortfolioRiskGuard(account, riskCfg) {
  const acct = normalizePaperAccount(account);
  const cfg = {
    enabled: riskCfg?.enabled !== false,
    maxOpenPositions: Math.max(0, Math.round(Number(riskCfg?.maxOpenPositions ?? 3))),
    dailyLossLimitPct: Math.max(0, Number(riskCfg?.dailyLossLimitPct ?? 3)),
    maxConsecutiveLosses: Math.max(0, Math.round(Number(riskCfg?.maxConsecutiveLosses ?? 3))),
    cooldownAction: riskCfg?.cooldownAction === 'pause' ? 'pause' : 'half_size',
  };

  const openCount = acct.positions.length;

  // Compute UTC today's realized PnL %
  const now = new Date();
  const utcDayStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const closedHistory = acct.history.filter(
    (h) => h.action === 'close_long' || h.action === 'close_short'
  );
  const todayRealized = closedHistory
    .filter((h) => Number(h.timestamp) >= utcDayStartMs)
    .reduce((s, h) => s + (Number(h.pnl) || 0), 0);
  const equityBase = Math.max(1000, acct.initialCapital || 100000);
  const dailyPnlPct = (todayRealized / equityBase) * 100;

  // Compute current consecutive losing streak (most recent closed trades first)
  let consecutiveLosses = 0;
  for (const h of closedHistory) {
    if ((Number(h.pnl) || 0) < 0) consecutiveLosses += 1;
    else break;
  }

  if (!cfg.enabled) {
    return {
      allowed: true,
      sizeMultiplier: 1,
      status: 'off',
      reason: '账户风控未开启',
      dailyPnlPct,
      consecutiveLosses,
      openCount,
    };
  }

  if (cfg.dailyLossLimitPct > 0 && dailyPnlPct <= -cfg.dailyLossLimitPct) {
    return {
      allowed: false,
      sizeMultiplier: 0,
      status: 'daily_halted',
      reason: `触发单日回撤熔断（今日已实现 ${dailyPnlPct.toFixed(2)}% ≤ -${cfg.dailyLossLimitPct}%）`,
      dailyPnlPct,
      consecutiveLosses,
      openCount,
    };
  }

  if (cfg.maxOpenPositions > 0 && openCount >= cfg.maxOpenPositions) {
    return {
      allowed: false,
      sizeMultiplier: 0,
      status: 'max_positions',
      reason: `已达最大同时持仓上限 (${openCount}/${cfg.maxOpenPositions})`,
      dailyPnlPct,
      consecutiveLosses,
      openCount,
    };
  }

  if (cfg.maxConsecutiveLosses > 0 && consecutiveLosses >= cfg.maxConsecutiveLosses) {
    if (cfg.cooldownAction === 'pause') {
      return {
        allowed: false,
        sizeMultiplier: 0,
        status: 'cooldown_paused',
        reason: `连亏 ${consecutiveLosses} 笔触发冷静期暂停开仓`,
        dailyPnlPct,
        consecutiveLosses,
        openCount,
      };
    }
    return {
      allowed: true,
      sizeMultiplier: 0.5,
      status: 'cooldown_half',
      reason: `连亏 ${consecutiveLosses} 笔，自动减半仓位风控`,
      dailyPnlPct,
      consecutiveLosses,
      openCount,
    };
  }

  return {
    allowed: true,
    sizeMultiplier: 1,
    status: 'ok',
    reason: '风控正常',
    dailyPnlPct,
    consecutiveLosses,
    openCount,
  };
}

export function executeServerPaperSignal(account, params) {
  const {
    symbol,
    market,
    signal,
    price,
    strategyConfig,
    reason,
    atr = 0,
    blockShortOpen = false,
    portfolioRisk = null,
  } = params;
  const acct = normalizePaperAccount(account);
  if (!Number.isFinite(price) || price <= 0 || signal === 'hold') {
    return { account: acct, actionSummary: '' };
  }

  const feeBps = Math.max(0, Number(strategyConfig?.feeBps) || 10);
  const feeRate = feeBps / 10000;
  const slPct = Math.max(0, Number(strategyConfig?.stopLossPct) || 0);
  const tpPct = Math.max(0, Number(strategyConfig?.takeProfitPct) || 0);
  const useAtrStops = Boolean(strategyConfig?.useAtrStops && atr > 0);
  const atrSlMult = Math.max(0.2, Number(strategyConfig?.atrSlMult) || 2);
  const atrTpMult = Math.max(0, Number(strategyConfig?.atrTpMult) || 4);
  const breakevenAt1R = Boolean(strategyConfig?.breakevenAt1R);
  const trailingStopPct = Math.max(0, Number(strategyConfig?.trailingStopPct) || 0);
  const riskPerTradePct = Math.max(0, Number(strategyConfig?.riskPerTradePct) || 0);
  const allowShort = Boolean(strategyConfig?.allowShort);
  const posPct = Math.min(50, Math.max(10, Number(strategyConfig?.positionPct) || 25));

  const computeSlTp = (side) => {
    let stopLoss;
    let takeProfit;
    if (useAtrStops) {
      stopLoss = side === 'long' ? Math.max(0, price - atr * atrSlMult) : price + atr * atrSlMult;
      if (atrTpMult > 0) {
        takeProfit = side === 'long' ? price + atr * atrTpMult : Math.max(0, price - atr * atrTpMult);
      }
    } else {
      if (slPct > 0) stopLoss = side === 'long' ? price * (1 - slPct / 100) : price * (1 + slPct / 100);
      if (tpPct > 0) takeProfit = side === 'long' ? price * (1 + tpPct / 100) : price * (1 - tpPct / 100);
    }
    const initialRisk = stopLoss && stopLoss > 0 ? Math.abs(price - stopLoss) : 0;
    return { stopLoss, takeProfit, initialRisk };
  };

  const computeBudget = (initialRisk) => {
    const maxBudget = Math.min(acct.cash * (posPct / 100), acct.cash);
    if (riskPerTradePct > 0 && initialRisk > 0) {
      const riskUsd = acct.cash * (riskPerTradePct / 100);
      const riskNotional = (riskUsd / initialRisk) * price;
      return Math.min(maxBudget, Math.max(100, riskNotional * (1 + feeRate)));
    }
    return maxBudget;
  };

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
      const guard = evaluatePortfolioRiskGuard(acct, portfolioRisk);
      if (!guard.allowed) {
        return { account: acct, actionSummary: `风控拦截开多: ${guard.reason}` };
      }
      const { stopLoss, takeProfit, initialRisk } = computeSlTp('long');
      const budget = computeBudget(initialRisk) * guard.sizeMultiplier;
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
        stopLoss,
        takeProfit,
        initialRisk: initialRisk || undefined,
        breakevenAt1R,
        breakevenMoved: false,
        trailingStopPct: trailingStopPct || undefined,
        highestPrice: price,
        lowestPrice: price,
        atrAtEntry: atr || undefined,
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
        actionSummary: `模拟开多 ${symbol} @ ${price} ($${notional.toFixed(0)}${stopLoss ? ` · SL ${stopLoss.toFixed(4)}` : ''})`,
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
    if (!existing && allowShort && !blockShortOpen && acct.cash >= 100) {
      const guard = evaluatePortfolioRiskGuard(acct, portfolioRisk);
      if (!guard.allowed) {
        return { account: acct, actionSummary: `风控拦截开空: ${guard.reason}` };
      }
      const { stopLoss, takeProfit, initialRisk } = computeSlTp('short');
      const budget = computeBudget(initialRisk) * guard.sizeMultiplier;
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
        stopLoss,
        takeProfit,
        initialRisk: initialRisk || undefined,
        breakevenAt1R,
        breakevenMoved: false,
        trailingStopPct: trailingStopPct || undefined,
        highestPrice: price,
        lowestPrice: price,
        atrAtEntry: atr || undefined,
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
        actionSummary: `模拟开空 ${symbol} @ ${price} ($${notional.toFixed(0)}${stopLoss ? ` · SL ${stopLoss.toFixed(4)}` : ''})`,
      };
    }
  }

  return { account: acct, actionSummary: '' };
}
