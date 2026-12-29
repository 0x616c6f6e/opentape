import {
  loadAllUserVaultsForDaemon,
  loadUserVault,
  saveUserVault,
} from './userStore.mjs';
import {
  calcTrendSummary,
  closePaperPositionOnAccount,
  evaluateStrategyOnCandles,
  executeServerPaperSignal,
  normalizePaperAccount,
} from './strategyEngine.mjs';

let daemonDeps = null;
let daemonTimer = null;
let tickInProgress = false;

const daemonStats = {
  running: false,
  startedAt: 0,
  lastTickAt: 0,
  tickCount: 0,
  lastError: null,
};

export function getDaemonRuntimeStats() {
  return { ...daemonStats };
}

function appendServerEvent(vault, event) {
  const existing = Array.isArray(vault.serverEvents) ? vault.serverEvents : [];
  vault.serverEvents = [event, ...existing].slice(0, 80);
}

function pickHigherTimeframe(tf) {
  const clean = String(tf || '15m').toLowerCase();
  if (clean === '1m' || clean === '5m' || clean === '15m' || clean === '1h') return '4h';
  if (clean === '4h') return '1d';
  return '1w';
}

async function confirmSignalWithAI(vault, task, evalRes, candles) {
  if (!daemonDeps?.callAI) return { confirmed: true, note: '' };
  try {
    const recent = candles
      .slice(-10)
      .map((c) => `O:${c.open} H:${c.high} L:${c.low} C:${c.close} V:${c.volume}`)
      .join('\n');

    // Gather higher-timeframe trend + live crypto derivatives context in parallel
    const htf = pickHigherTimeframe(task.timeframe);
    const [htfRes, derivRes] = await Promise.allSettled([
      daemonDeps.fetchCandles
        ? daemonDeps.fetchCandles(task.market, task.symbol, htf, vault)
        : Promise.resolve(null),
      task.market === 'crypto' && daemonDeps.fetchCryptoDerivatives
        ? daemonDeps.fetchCryptoDerivatives(task.symbol, vault)
        : Promise.resolve(null),
    ]);

    let htfLine = 'Higher-TF Trend: N/A';
    if (htfRes.status === 'fulfilled' && htfRes.value?.candles?.length) {
      const ts = calcTrendSummary(htfRes.value.candles, 50);
      if (ts) {
        htfLine = `Higher-TF (${htf.toUpperCase()}) EMA50=${ts.ema.toFixed(4)} | Price ${
          ts.above ? 'ABOVE' : 'BELOW'
        } EMA50 (${ts.diffPct >= 0 ? '+' : ''}${ts.diffPct.toFixed(2)}%)`;
      }
    }

    let derivLine = '';
    if (derivRes.status === 'fulfilled' && derivRes.value) {
      const d = derivRes.value;
      derivLine = `Crypto Derivatives (${d.provider}): Funding=${d.fundingPct.toFixed(
        4
      )}%/8h (Ann ${d.fundingAnnualizedPct.toFixed(0)}%) | OI=$${(
        d.openInterestUsd / 1e6
      ).toFixed(1)}M | 24hChg=${d.change24hPct.toFixed(2)}% | Tag=${d.tagLabel}`;
    }

    const acct = normalizePaperAccount(vault.preferences?.paperAccount);
    const openPosLine = `Open Paper Positions: ${acct.positions.length} | Available Cash: $${acct.cash.toFixed(0)}`;

    const messages = [
      {
        role: 'system',
        content:
          'You are a senior crypto/multi-asset quantitative risk gatekeeper. Evaluate whether this rule-based trade signal has positive expected value given higher-timeframe trend, volume ratio, ATR volatility, and derivatives crowding (funding rate / OI). Return ONLY valid JSON: {"confirm": true|false, "confidence": 1-10, "note": "简洁一句中文风控结论（不超过35字）"}. Reject obvious counter-trend catches, crowded-funding traps, or low-volume fakeouts.',
      },
      {
        role: 'user',
        content: [
          `Asset: ${task.symbol} (${task.market}) | TF: ${task.timeframe}`,
          `Rule Signal: ${evalRes.signal.toUpperCase()} @ ${evalRes.closePrice}`,
          `Rule Reason: ${evalRes.reason}`,
          `Indicators: ${evalRes.indicatorsText}`,
          htfLine,
          derivLine,
          openPosLine,
          `Last 10 Bars:\n${recent}`,
        ]
          .filter(Boolean)
          .join('\n'),
      },
    ];

    // Prefer L2 (e.g. Claude Sonnet / standard reasoning model), fallback to L1
    let resp;
    try {
      resp = await daemonDeps.callAI(vault, 'L2', messages, 0.1);
    } catch {
      resp = await daemonDeps.callAI(vault, 'L1', messages, 0.1);
    }

    const cleaned = String(resp.content || '')
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const s = cleaned.indexOf('{');
    const e = cleaned.lastIndexOf('}');
    if (s !== -1 && e > s) {
      const parsed = JSON.parse(cleaned.slice(s, e + 1));
      const conf = Number(parsed.confidence);
      const confTag = Number.isFinite(conf) ? `[置信${Math.max(1, Math.min(10, Math.round(conf)))}/10] ` : '';
      return {
        confirmed: parsed.confirm !== false,
        note: `${confTag}${String(parsed.note || '').trim()}`,
      };
    }
    return { confirmed: true, note: '' };
  } catch (err) {
    // Fail-open with warning note so transient AI outage doesn't freeze deterministic rules
    return {
      confirmed: true,
      note: `AI 复核跳过 (${err instanceof Error ? err.message : '异常'})`,
    };
  }
}

async function evaluateSingleTaskForVault(vault, task, { forceRun = false } = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  const intervalSec = Math.max(30, Number(task.intervalSeconds) || 60);
  if (!forceRun && task.lastCheckedAt && nowSec - task.lastCheckedAt < intervalSec) {
    return { ran: false, changed: false };
  }

  const res = await daemonDeps.fetchCandles(task.market, task.symbol, task.timeframe, vault);
  const candles = res.candles;
  const evalRes = evaluateStrategyOnCandles(candles, task.strategy);

  task.lastCheckedAt = nowSec;
  task.lastPrice = evalRes.closePrice;
  task.lastSignal = evalRes.signal;
  task.lastReason = evalRes.reason;
  task.lastProvider = res.provider;
  task.lastError = null;

  let paperAction = '';
  let exchangeAction = '';
  let webhookStatus = '';
  let aiNote = '';
  let triggeredNewSignal = false;

  const barKey = `${evalRes.barTime}:${evalRes.signal}`;
  const isNewTrigger =
    evalRes.signal !== 'hold' && (forceRun || task.lastTriggeredBarKey !== barKey);

  if (isNewTrigger) {
    let allowExecute = true;
    if (task.requireAiConfirm) {
      const aiCheck = await confirmSignalWithAI(vault, task, evalRes, candles);
      aiNote = aiCheck.note;
      if (!aiCheck.confirmed) {
        allowExecute = false;
        appendServerEvent(vault, {
          id: `se_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          timestamp: Date.now(),
          taskId: task.id,
          symbol: task.symbol,
          market: task.market,
          timeframe: task.timeframe,
          signal: evalRes.signal,
          price: evalRes.closePrice,
          reason: `${evalRes.reason}（被 AI 复核拦截：${aiCheck.note || '假突破风险'}）`,
          paperAction: '已拦截',
          webhookStatus: '未推送',
        });
      }
    }

    if (allowExecute) {
      triggeredNewSignal = true;
      task.lastTriggeredBarKey = barKey;
      task.lastTriggeredAt = nowSec;

      if (task.autoPaper) {
        const exec = executeServerPaperSignal(vault.preferences.paperAccount, {
          symbol: task.symbol,
          market: task.market,
          signal: evalRes.signal,
          price: evalRes.closePrice,
          strategyConfig: task.strategy,
          reason: evalRes.reason,
          atr: evalRes.atr || 0,
          blockShortOpen: Boolean(evalRes.blockShortOpen),
          portfolioRisk: vault.preferences?.portfolioRisk,
        });
        vault.preferences.paperAccount = exec.account;
        paperAction = exec.actionSummary;
      }

      if (task.autoExchange && daemonDeps.executeExchangeSignal) {
        try {
          const exRes = await daemonDeps.executeExchangeSignal(vault, task, evalRes);
          exchangeAction = exRes?.actionSummary || '';
        } catch (err) {
          exchangeAction = `✕ 实盘失败: ${err instanceof Error ? err.message : String(err)}`;
        }
      }

      const combinedAction = [exchangeAction, paperAction].filter(Boolean).join(' | ');

      if (task.pushWebhook && vault.secrets?.webhookUrl) {
        try {
          const wh = await daemonDeps.dispatchWebhook(vault, {
            type: 'ai_news',
            symbol: task.symbol,
            market: task.market,
            sentiment: evalRes.signal === 'buy' ? 'bullish' : 'bearish',
            impactScore: exchangeAction ? 9 : 8,
            novelty: exchangeAction ? '7×24 实盘策略执行' : '7×24 量化策略信号',
            title: `${task.symbol} (${String(task.timeframe).toUpperCase()}) 触发${
              evalRes.signal === 'buy' ? '买入做多' : '卖出/离场'
            }信号 @ ${evalRes.closePrice}`,
            summary: `${evalRes.reason}${aiNote ? ` · AI复核: ${aiNote}` : ''}`,
            reason: [
              evalRes.indicatorsText ? `指标：${evalRes.indicatorsText}` : '',
              exchangeAction ? `交易所：${exchangeAction}` : '',
              paperAction ? `模拟盘：${paperAction}` : '',
            ]
              .filter(Boolean)
              .join(' | '),
            source: `OpenTape 7×24 (${res.provider})`,
            tier: 'Quant',
            model: task.name || task.strategy?.strategyId || 'strategy',
          });
          webhookStatus = `✓ ${wh.format} (${wh.ms}ms)`;
        } catch (err) {
          webhookStatus = `✕ ${err instanceof Error ? err.message : '推送失败'}`;
        }
      }

      appendServerEvent(vault, {
        id: `se_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: Date.now(),
        taskId: task.id,
        symbol: task.symbol,
        market: task.market,
        timeframe: task.timeframe,
        signal: evalRes.signal,
        price: evalRes.closePrice,
        reason: `${evalRes.reason}${aiNote ? ` · AI: ${aiNote}` : ''}`,
        paperAction: combinedAction,
        webhookStatus,
      });
    }
  }

  return {
    ran: true,
    changed: true,
    triggeredNewSignal,
    evalRes,
    paperAction,
    webhookStatus,
  };
}

/**
 * Checks open Paper Trading positions for SL/TP triggers 7x24 even when browser is closed.
 */
async function checkOpenPaperPositionsSLTPForVault(vault) {
  const acct = normalizePaperAccount(vault.preferences?.paperAccount);
  const guarded = acct.positions.filter(
    (p) => p.stopLoss || p.takeProfit || p.trailingStopPct || p.breakevenAt1R || p.liquidationPrice
  );
  if (guarded.length === 0) return false;

  let changed = false;
  let currentAcct = acct;

  // Group by unique symbol+market to avoid duplicate fetches
  const seen = new Map();
  for (const pos of guarded) {
    const k = `${pos.market}:${pos.symbol}`;
    if (seen.has(k)) continue;
    try {
      const res = await daemonDeps.fetchCandles(pos.market, pos.symbol, '15m', vault);
      const last = res.candles[res.candles.length - 1];
      if (last && Number.isFinite(last.close)) {
        seen.set(k, { price: last.close, high: last.high, low: last.low, provider: res.provider });
      }
    } catch {
      // ignore transient quote error
    }
  }

  for (const pos of guarded) {
    const info = seen.get(`${pos.market}:${pos.symbol}`);
    if (!info) continue;
    const px = info.price;

    // 1. Update peak favorable price, 1R breakeven move & trailing stop dynamically
    const livePos = currentAcct.positions.find((p) => p.id === pos.id);
    if (!livePos) continue;

    if (livePos.side === 'long') {
      const prevHigh = Number(livePos.highestPrice) || livePos.entryPrice;
      const nextHigh = Math.max(prevHigh, px, info.high || px);
      if (nextHigh > prevHigh) {
        livePos.highestPrice = nextHigh;
        changed = true;
      }
      if (
        livePos.breakevenAt1R &&
        !livePos.breakevenMoved &&
        Number(livePos.initialRisk) > 0 &&
        nextHigh >= livePos.entryPrice + Number(livePos.initialRisk)
      ) {
        livePos.stopLoss = Math.max(Number(livePos.stopLoss) || 0, livePos.entryPrice);
        livePos.breakevenMoved = true;
        changed = true;
      }
      if (Number(livePos.trailingStopPct) > 0) {
        const trailSl = nextHigh * (1 - Number(livePos.trailingStopPct) / 100);
        if (!livePos.stopLoss || trailSl > livePos.stopLoss) {
          livePos.stopLoss = trailSl;
          if (trailSl >= livePos.entryPrice) livePos.breakevenMoved = true;
          changed = true;
        }
      }
    } else {
      const prevLow = Number(livePos.lowestPrice) || livePos.entryPrice;
      const nextLow = Math.min(prevLow, px, info.low || px);
      if (nextLow < prevLow) {
        livePos.lowestPrice = nextLow;
        changed = true;
      }
      if (
        livePos.breakevenAt1R &&
        !livePos.breakevenMoved &&
        Number(livePos.initialRisk) > 0 &&
        nextLow <= livePos.entryPrice - Number(livePos.initialRisk)
      ) {
        livePos.stopLoss = livePos.stopLoss
          ? Math.min(livePos.stopLoss, livePos.entryPrice)
          : livePos.entryPrice;
        livePos.breakevenMoved = true;
        changed = true;
      }
      if (Number(livePos.trailingStopPct) > 0) {
        const trailSl = nextLow * (1 + Number(livePos.trailingStopPct) / 100);
        if (!livePos.stopLoss || trailSl < livePos.stopLoss) {
          livePos.stopLoss = trailSl;
          if (trailSl <= livePos.entryPrice) livePos.breakevenMoved = true;
          changed = true;
        }
      }
    }

    // 2. Check Liquidation & SL/TP trigger
    let triggerReason = '';
    if (livePos.side === 'long') {
      if (livePos.liquidationPrice && px <= livePos.liquidationPrice) {
        triggerReason = `7×24 合约触发强平 (${livePos.leverage || 1}x)`;
      } else if (livePos.stopLoss && px <= livePos.stopLoss) {
        triggerReason = livePos.breakevenMoved ? '7×24 触发追踪/保本止盈' : '7×24 触发硬止损';
      } else if (livePos.takeProfit && px >= livePos.takeProfit) {
        triggerReason = '7×24 触发目标止盈';
      }
    } else {
      if (livePos.liquidationPrice && px >= livePos.liquidationPrice) {
        triggerReason = `7×24 合约空单触发强平 (${livePos.leverage || 1}x)`;
      } else if (livePos.stopLoss && px >= livePos.stopLoss) {
        triggerReason = livePos.breakevenMoved ? '7×24 触发空单追踪/保本' : '7×24 触发空单止损';
      } else if (livePos.takeProfit && px <= livePos.takeProfit) {
        triggerReason = '7×24 触发空单止盈';
      }
    }
    if (!triggerReason) continue;

    const { account: nextAcct, closed } = closePaperPositionOnAccount(
      currentAcct,
      livePos.id,
      px,
      10,
      triggerReason
    );
    if (!closed) continue;
    currentAcct = nextAcct;
    changed = true;

    let webhookStatus = '';
    if (vault.preferences?.webhookEnabled && vault.preferences?.webhookPushOnPriceAlert && vault.secrets?.webhookUrl) {
      try {
        const wh = await daemonDeps.dispatchWebhook(vault, {
          type: 'price_alert',
          symbol: pos.symbol,
          market: pos.market,
          sentiment: closed.pnl >= 0 ? 'bullish' : 'bearish',
          title: `${pos.symbol} ${triggerReason} @ ${px}`,
          summary: `模拟盘自动平仓 · 盈亏 ${closed.pnl >= 0 ? '+' : '-'}$${Math.abs(closed.pnl).toFixed(2)} (${closed.pnl >= 0 ? '+' : ''}${closed.pnlPct.toFixed(2)}%)`,
          source: `OpenTape 7×24 (${info.provider})`,
        });
        webhookStatus = `✓ ${wh.format} (${wh.ms}ms)`;
      } catch (err) {
        webhookStatus = `✕ ${err instanceof Error ? err.message : '推送失败'}`;
      }
    }

    appendServerEvent(vault, {
      id: `se_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      taskId: 'sltp_guard',
      symbol: pos.symbol,
      market: pos.market,
      timeframe: '15m',
      signal: pos.side === 'long' ? 'sell' : 'buy',
      price: px,
      reason: triggerReason,
      paperAction: `平仓盈亏 ${closed.pnl >= 0 ? '+' : '-'}$${Math.abs(closed.pnl).toFixed(2)}`,
      webhookStatus,
    });
  }

  if (changed) {
    vault.preferences.paperAccount = currentAcct;
  }
  return changed;
}

function extractJsonObj(raw) {
  const cleaned = String(raw || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const s = cleaned.indexOf('{');
  const e = cleaned.lastIndexOf('}');
  if (s === -1 || e <= s) return null;
  try {
    return JSON.parse(cleaned.slice(s, e + 1));
  } catch {
    return null;
  }
}

function hasPushedKey(vault, key) {
  const list = Array.isArray(vault.serverNewsState?.pushedKeys)
    ? vault.serverNewsState.pushedKeys
    : [];
  return list.includes(key);
}

function recordPushedKey(vault, key) {
  const prev = Array.isArray(vault.serverNewsState?.pushedKeys)
    ? vault.serverNewsState.pushedKeys
    : [];
  vault.serverNewsState = {
    ...(vault.serverNewsState || {}),
    pushedKeys: [key, ...prev.filter((k) => k !== key)].slice(0, 200),
  };
}

/**
 * 7x24 Server-side News Monitor + L1 AI Auto-Scoring + Translator + Jev Screening + Webhook Push.
 * Runs even when the browser tab is unfocused, minimized, or completely closed!
 */
async function checkServerNewsRadarForVault(vault) {
  const newsCfg = vault.newsConfig;
  const prefs = vault.preferences || {};
  if (!daemonDeps?.collectNews) return false;
  if (!newsCfg?.enabled || !(Number(newsCfg.intervalSeconds) > 0)) return false;
  if (!prefs.webhookEnabled || !vault.secrets?.webhookUrl) return false;

  const nowSec = Math.floor(Date.now() / 1000);
  const state = vault.serverNewsState || {
    lastCollectedAt: 0,
    hydrated: false,
    seenIds: [],
    pushedKeys: [],
  };
  const intervalSec = Math.max(30, Number(newsCfg.intervalSeconds) || 60);
  if (state.lastCollectedAt && nowSec - state.lastCollectedAt < intervalSec) {
    return false;
  }

  const collected = await daemonDeps.collectNews(vault);
  const items = Array.isArray(collected?.items) ? collected.items : [];
  const seenSet = new Set(Array.isArray(state.seenIds) ? state.seenIds : []);
  const wasHydrated = Boolean(state.hydrated);

  const keywords = Array.isArray(newsCfg.keywords)
    ? newsCfg.keywords.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean)
    : [];

  const newlyArrived = [];
  for (const item of items) {
    if (!item?.id) continue;
    if (!seenSet.has(item.id)) {
      seenSet.add(item.id);
      if (wasHydrated) {
        const hay = `${item.title || ''} ${item.summary || ''}`.toLowerCase();
        const matchedKw = keywords.filter((kw) => hay.includes(kw));
        if (newsCfg.onlyKeywordMatches && keywords.length > 0 && matchedKw.length === 0) {
          continue;
        }
        newlyArrived.push({ ...item, matchedKeywords: matchedKw });
      }
    }
  }

  vault.serverNewsState = {
    ...state,
    lastCollectedAt: nowSec,
    hydrated: true,
    seenIds: Array.from(seenSet).slice(-300),
  };

  if (!wasHydrated || newlyArrived.length === 0) {
    return true;
  }

  const minImpact = Number(prefs.webhookMinImpact) || 7;
  const sentFilter = prefs.webhookSentimentFilter || 'directional';

  for (const article of newlyArrived.slice(0, 3)) {
    // 1. Optional Jev System-1 auto-screen
    if (prefs.jevAutoScreenNews && prefs.webhookPushOnJevSignal && vault.secrets?.jevApiKey && daemonDeps.screenJev) {
      const jevKey = `jev:${article.id}`;
      if (!hasPushedKey(vault, jevKey)) {
        try {
          const jev = await daemonDeps.screenJev(vault, article);
          const passSent = sentFilter === 'all' || jev.sentiment !== 'neutral';
          if (jev.impactScore10 >= minImpact && passSent) {
            recordPushedKey(vault, jevKey);
            let webhookStatus = '';
            try {
              const wh = await daemonDeps.dispatchWebhook(vault, {
                type: 'jev_news',
                symbol: article.symbol,
                market: article.market,
                sentiment: jev.sentiment,
                impactScore: jev.impactScore10,
                novelty: `突发概率 ${(jev.breakingProb * 100).toFixed(0)}%`,
                title: article.title,
                summary: article.summary || article.title,
                reason: `7×24 后台 Jev 方向置信 ${(jev.sentimentConfidence * 100).toFixed(0)}%`,
                source: article.source,
                tier: 'Jev',
                model: prefs.jevModel || 'jev-latest',
                url: article.url,
              });
              webhookStatus = `✓ ${wh.format} (${wh.ms}ms)`;
            } catch (err) {
              webhookStatus = `✕ ${err instanceof Error ? err.message : '推送失败'}`;
            }
            appendServerEvent(vault, {
              id: `se_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              timestamp: Date.now(),
              taskId: 'news_jev',
              symbol: article.symbol,
              market: article.market,
              timeframe: 'NEWS',
              signal: jev.sentiment === 'bearish' ? 'sell' : 'buy',
              price: 0,
              reason: `[Jev ${jev.impactScore10}/10] ${article.title}`,
              paperAction: '',
              webhookStatus,
            });
          }
        } catch {
          // ignore transient Jev error
        }
      }
    }

    // 2. Optional AI L1 auto-score + dedicated translator
    if (prefs.aiAutoAnalyzeNews && prefs.webhookPushOnAINews && daemonDeps.callAI) {
      const aiKey = `ai:${article.id}`;
      if (!hasPushedKey(vault, aiKey)) {
        try {
          const enSys = `You are a Wall Street buy-side event-driven analyst. Evaluate this news item strictly in English and return ONLY one valid JSON object:
{"summary":"Concise 1-sentence factual takeaway (max 25 words)","sentiment":"bullish"|"bearish"|"neutral","impactScore":1-10,"novelty":"Breaking"|"Update"|"Opinion","reason":"Concise market-impact rationale (max 35 words)"}`;
          const enUser = `Asset: ${article.symbol} (${article.market})\nSource: ${article.source}\nHeadline: ${article.title}\nSummary: ${article.summary || 'N/A'}`;
          const st1 = await daemonDeps.callAI(
            vault,
            'L1',
            [
              { role: 'system', content: enSys },
              { role: 'user', content: enUser },
            ],
            0.15
          );
          const parsed = extractJsonObj(st1.content);
          if (parsed) {
            const sentRaw = String(parsed.sentiment ?? 'neutral').toLowerCase();
            const sentiment = sentRaw === 'bullish' || sentRaw === 'bearish' ? sentRaw : 'neutral';
            const impactScore = Math.max(1, Math.min(10, Math.round(Number(parsed.impactScore) || 5)));
            const passSent = sentFilter === 'all' || sentiment !== 'neutral';

            if (impactScore >= minImpact && passSent) {
              let zhSummary = String(parsed.summary ?? article.title).trim();
              let zhReason = String(parsed.reason ?? '').trim();
              if (prefs.aiTranslateToZh !== false) {
                try {
                  const tr = await daemonDeps.callAI(
                    vault,
                    'translator',
                    [
                      {
                        role: 'system',
                        content:
                          'Translate financial news analysis EN -> Simplified Chinese. Return ONLY valid JSON: {"zhSummary":"...","zhReason":"..."}. Preserve tickers and numbers verbatim.',
                      },
                      { role: 'user', content: JSON.stringify({ summary: zhSummary, reason: zhReason }) },
                    ],
                    0.1
                  );
                  const tj = extractJsonObj(tr.content);
                  if (tj?.zhSummary) zhSummary = String(tj.zhSummary).trim();
                  if (tj?.zhReason) zhReason = String(tj.zhReason).trim();
                } catch {
                  // fallback to English
                }
              }

              recordPushedKey(vault, aiKey);
              let webhookStatus = '';
              try {
                const wh = await daemonDeps.dispatchWebhook(vault, {
                  type: 'ai_news',
                  symbol: article.symbol,
                  market: article.market,
                  sentiment,
                  impactScore,
                  novelty: String(parsed.novelty || '7×24 新闻信号'),
                  title: article.title,
                  summary: zhSummary,
                  reason: zhReason,
                  source: article.source,
                  tier: 'L1',
                  model: `${st1.provider || 'AI'}·${st1.model}`,
                  url: article.url,
                });
                webhookStatus = `✓ ${wh.format} (${wh.ms}ms)`;
              } catch (err) {
                webhookStatus = `✕ ${err instanceof Error ? err.message : '推送失败'}`;
              }

              appendServerEvent(vault, {
                id: `se_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                timestamp: Date.now(),
                taskId: 'news_ai',
                symbol: article.symbol,
                market: article.market,
                timeframe: 'NEWS',
                signal: sentiment === 'bearish' ? 'sell' : 'buy',
                price: 0,
                reason: `[AI ${impactScore}/10] ${zhSummary}`,
                paperAction: '',
                webhookStatus,
              });
            }
          }
        } catch {
          // ignore transient AI error
        }
      }
    }
  }

  return true;
}

/**
 * 7x24 Server-side Price Alert watcher (chart right-click price alerts work even with browser closed!)
 */
async function checkPriceAlertsForVault(vault) {
  const alerts = Array.isArray(vault.preferences?.priceAlerts)
    ? vault.preferences.priceAlerts
    : [];
  const activeAlerts = alerts.filter((a) => a && !a.triggered && Number(a.price) > 0);
  if (activeAlerts.length === 0) return false;

  const priceByKey = new Map();
  for (const al of activeAlerts) {
    const k = `${al.market}:${al.symbol}`;
    if (priceByKey.has(k)) continue;
    try {
      const res = await daemonDeps.fetchCandles(al.market, al.symbol, '15m', vault);
      const last = res.candles[res.candles.length - 1];
      if (last && Number.isFinite(last.close) && last.close > 0) {
        priceByKey.set(k, { price: last.close, provider: res.provider });
      }
    } catch {
      // ignore transient error
    }
  }

  let changed = false;
  const prefs = vault.preferences || {};

  for (const al of activeAlerts) {
    const info = priceByKey.get(`${al.market}:${al.symbol}`);
    if (!info) continue;
    const hit =
      (al.direction === 'above' && info.price >= al.price) ||
      (al.direction === 'below' && info.price <= al.price);
    if (!hit) continue;

    al.triggered = true;
    changed = true;

    const dedupeKey = `alert:${al.id}`;
    let webhookStatus = '';
    if (
      prefs.webhookEnabled &&
      prefs.webhookPushOnPriceAlert &&
      vault.secrets?.webhookUrl &&
      !hasPushedKey(vault, dedupeKey)
    ) {
      recordPushedKey(vault, dedupeKey);
      try {
        const wh = await daemonDeps.dispatchWebhook(vault, {
          type: 'price_alert',
          symbol: al.symbol,
          market: al.market,
          sentiment: al.direction === 'above' ? 'bullish' : 'bearish',
          title: `${al.symbol} 价格${al.direction === 'above' ? '向上突破' : '向下跌破'} ${al.price}`,
          summary: `7×24 后台监测现价 ${info.price}，已触发设定预警价 ${al.price}`,
          source: `OpenTape 7×24 (${info.provider})`,
          price: info.price,
          targetPrice: al.price,
          direction: al.direction,
        });
        webhookStatus = `✓ ${wh.format} (${wh.ms}ms)`;
      } catch (err) {
        webhookStatus = `✕ ${err instanceof Error ? err.message : '推送失败'}`;
      }
    }

    appendServerEvent(vault, {
      id: `se_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      taskId: 'price_alert',
      symbol: al.symbol,
      market: al.market,
      timeframe: 'ALERT',
      signal: al.direction === 'above' ? 'buy' : 'sell',
      price: info.price,
      reason: `价格${al.direction === 'above' ? '突破' : '跌破'}预警线 ${al.price}`,
      paperAction: '',
      webhookStatus,
    });
  }

  return changed;
}

/**
 * 7x24 Crypto Derivatives Alpha Scanner Auto-Push.
 * Periodically scans liquid USDT perpetuals for high-score squeeze/breakout opportunities
 * and pushes to the user's Webhook with a 4-hour per-symbol cooldown.
 */
async function checkCryptoAlphaScannerForVault(vault) {
  const prefs = vault.preferences || {};
  if (!daemonDeps?.scanCryptoMarket) return false;
  if (!prefs.cryptoScannerAutoPush || !prefs.webhookEnabled || !vault.secrets?.webhookUrl) {
    return false;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const state = vault.serverNewsState || {};
  const intervalSec = Math.max(300, (Number(prefs.cryptoScannerIntervalMin) || 15) * 60);
  if (state.lastScannerAt && nowSec - state.lastScannerAt < intervalSec) {
    return false;
  }

  const scan = await daemonDeps.scanCryptoMarket(vault);
  const items = Array.isArray(scan?.items) ? scan.items : [];
  const minScore = Math.max(60, Math.min(98, Number(prefs.cryptoScannerMinScore) || 85));
  const pushedMap =
    state.scannerPushedAt && typeof state.scannerPushedAt === 'object'
      ? { ...state.scannerPushedAt }
      : {};

  // Clean expired cooldown entries (> 4 hours)
  const cooldownSec = 4 * 3600;
  for (const [k, ts] of Object.entries(pushedMap)) {
    if (nowSec - Number(ts) > cooldownSec) delete pushedMap[k];
  }

  const candidates = items
    .filter(
      (it) =>
        it.tag !== 'neutral' &&
        it.alphaScore >= minScore &&
        !pushedMap[`${it.symbol}:${it.tag}`]
    )
    .slice(0, 2);

  for (const item of candidates) {
    pushedMap[`${item.symbol}:${item.tag}`] = nowSec;
    const sentiment =
      item.tag === 'crowded_long' ? 'bearish' : 'bullish';
    let webhookStatus = '';
    try {
      const wh = await daemonDeps.dispatchWebhook(vault, {
        type: 'ai_news',
        symbol: item.symbol,
        market: 'crypto',
        sentiment,
        impactScore: Math.min(10, Math.max(7, Math.round(item.alphaScore / 10))),
        novelty: `${item.tagLabel} · Alpha ${item.alphaScore}`,
        title: `${item.symbol} ${item.tagLabel} @ ${item.markPrice} (24h ${
          item.change24hPct >= 0 ? '+' : ''
        }${item.change24hPct.toFixed(2)}%)`,
        summary: item.rationale,
        reason: `费率 ${item.fundingPct.toFixed(4)}%/8h · 基差 ${item.basisPct.toFixed(
          2
        )}% · OI $${(item.openInterestUsd / 1e6).toFixed(1)}M · 24h额 $${(
          item.volume24hUsd / 1e6
        ).toFixed(1)}M`,
        source: `OpenTape 7×24 加密雷达 (${scan.provider})`,
        tier: 'Quant',
        model: 'Crypto-Alpha-Scanner',
      });
      webhookStatus = `✓ ${wh.format} (${wh.ms}ms)`;
    } catch (err) {
      webhookStatus = `✕ ${err instanceof Error ? err.message : '推送失败'}`;
    }

    appendServerEvent(vault, {
      id: `se_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      taskId: 'crypto_scanner',
      symbol: item.symbol,
      market: 'crypto',
      timeframe: 'PERP',
      signal: sentiment === 'bearish' ? 'sell' : 'buy',
      price: item.markPrice,
      reason: `[${item.tagLabel} ${item.alphaScore}分] ${item.rationale}`,
      paperAction: '',
      webhookStatus,
    });
  }

  vault.serverNewsState = {
    ...state,
    lastScannerAt: nowSec,
    scannerPushedAt: pushedMap,
  };
  return true;
}

async function runDaemonTick() {
  if (!daemonDeps || tickInProgress) return;
  tickInProgress = true;
  daemonStats.lastTickAt = Math.floor(Date.now() / 1000);
  daemonStats.tickCount += 1;

  try {
    const entries = loadAllUserVaultsForDaemon();
    for (const { user, vault } of entries) {
      const tasks = Array.isArray(vault.serverTasks) ? vault.serverTasks : [];
      const enabledTasks = tasks.filter((t) => t && t.enabled);
      let dirty = false;

      for (const task of enabledTasks) {
        try {
          const outcome = await evaluateSingleTaskForVault(vault, task, { forceRun: false });
          if (outcome.changed) dirty = true;
        } catch (err) {
          task.lastCheckedAt = Math.floor(Date.now() / 1000);
          task.lastError = err instanceof Error ? err.message : String(err);
          dirty = true;
        }
      }

      try {
        const sltpChanged = await checkOpenPaperPositionsSLTPForVault(vault);
        if (sltpChanged) dirty = true;
      } catch {
        // ignore SL/TP guard errors
      }

      try {
        const alertsChanged = await checkPriceAlertsForVault(vault);
        if (alertsChanged) dirty = true;
      } catch {
        // ignore price alert errors
      }

      try {
        const newsChanged = await checkServerNewsRadarForVault(vault);
        if (newsChanged) dirty = true;
      } catch {
        // ignore news radar errors
      }

      try {
        const scannerChanged = await checkCryptoAlphaScannerForVault(vault);
        if (scannerChanged) dirty = true;
      } catch {
        // ignore crypto scanner errors
      }

      if (dirty) {
        try {
          saveUserVault(user, vault);
        } catch (err) {
          daemonStats.lastError = err instanceof Error ? err.message : String(err);
        }
      }
    }
  } catch (err) {
    daemonStats.lastError = err instanceof Error ? err.message : String(err);
  } finally {
    tickInProgress = false;
  }
}

export async function runUserTasksNow(user, targetTaskId = '') {
  if (!daemonDeps) {
    throw new Error('7×24 策略守护引擎尚未初始化');
  }
  const vault = loadUserVault(user);
  const tasks = Array.isArray(vault.serverTasks) ? vault.serverTasks : [];
  const candidates = targetTaskId
    ? tasks.filter((t) => t.id === targetTaskId)
    : tasks.filter((t) => t.enabled);

  const results = [];
  for (const task of candidates) {
    try {
      const outcome = await evaluateSingleTaskForVault(vault, task, { forceRun: true });
      results.push({
        taskId: task.id,
        symbol: task.symbol,
        ok: true,
        signal: outcome.evalRes?.signal ?? 'hold',
        price: outcome.evalRes?.closePrice ?? 0,
        reason: outcome.evalRes?.reason ?? '',
        paperAction: outcome.paperAction ?? '',
        webhookStatus: outcome.webhookStatus ?? '',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      task.lastCheckedAt = Math.floor(Date.now() / 1000);
      task.lastError = msg;
      results.push({
        taskId: task.id,
        symbol: task.symbol,
        ok: false,
        error: msg,
      });
    }
  }

  const sltpChanged = await checkOpenPaperPositionsSLTPForVault(vault);
  if (candidates.length > 0 || sltpChanged) {
    saveUserVault(user, vault);
  }

  return {
    results,
    daemon: getDaemonRuntimeStats(),
    tasks: vault.serverTasks || [],
    events: vault.serverEvents || [],
    paperAccount: normalizePaperAccount(vault.preferences?.paperAccount),
  };
}

export function startStrategyDaemon(deps) {
  daemonDeps = deps;
  if (daemonTimer) return;
  daemonStats.running = true;
  daemonStats.startedAt = Math.floor(Date.now() / 1000);
  daemonTimer = setInterval(() => {
    void runDaemonTick();
  }, 15000);
  if (typeof daemonTimer.unref === 'function') {
    daemonTimer.unref();
  }
  // Initial warm tick 5 seconds after startup
  const warmTimer = setTimeout(() => {
    void runDaemonTick();
  }, 5000);
  if (typeof warmTimer.unref === 'function') {
    warmTimer.unref();
  }
  console.log('[OpenTape] 7x24 Strategy Daemon started (tick interval: 15s)');
}

export function stopStrategyDaemon() {
  if (daemonTimer) {
    clearInterval(daemonTimer);
    daemonTimer = null;
  }
  daemonStats.running = false;
}
