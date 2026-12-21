import {
  loadAllUserVaultsForDaemon,
  loadUserVault,
  saveUserVault,
} from './userStore.mjs';
import {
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

async function confirmSignalWithAI(vault, task, evalRes, candles) {
  if (!daemonDeps?.callAI) return { confirmed: true, note: '' };
  try {
    const recent = candles
      .slice(-8)
      .map((c) => `O:${c.open} H:${c.high} L:${c.low} C:${c.close} V:${c.volume}`)
      .join('\n');
    const messages = [
      {
        role: 'system',
        content:
          'You are a quantitative trading risk filter. Return ONLY JSON: {"confirm": true|false, "note": "brief 1-sentence Chinese rationale"}. Reject obvious false breakouts or extreme exhaustion.',
      },
      {
        role: 'user',
        content: `Asset: ${task.symbol} (${task.market}) | TF: ${task.timeframe}\nRule Signal: ${evalRes.signal.toUpperCase()} @ ${evalRes.closePrice}\nRule Reason: ${evalRes.reason}\nIndicators: ${evalRes.indicatorsText}\nLast 8 Bars:\n${recent}`,
      },
    ];
    const resp = await daemonDeps.callAI(vault, 'L1', messages, 0.1);
    const cleaned = String(resp.content || '')
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const s = cleaned.indexOf('{');
    const e = cleaned.lastIndexOf('}');
    if (s !== -1 && e > s) {
      const parsed = JSON.parse(cleaned.slice(s, e + 1));
      return {
        confirmed: parsed.confirm !== false,
        note: String(parsed.note || '').trim(),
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
        });
        vault.preferences.paperAccount = exec.account;
        paperAction = exec.actionSummary;
      }

      if (task.pushWebhook && vault.secrets?.webhookUrl) {
        try {
          const wh = await daemonDeps.dispatchWebhook(vault, {
            type: 'ai_news',
            symbol: task.symbol,
            market: task.market,
            sentiment: evalRes.signal === 'buy' ? 'bullish' : 'bearish',
            impactScore: 8,
            novelty: '7×24 量化策略信号',
            title: `${task.symbol} (${String(task.timeframe).toUpperCase()}) 触发${
              evalRes.signal === 'buy' ? '买入做多' : '卖出/离场'
            }信号 @ ${evalRes.closePrice}`,
            summary: `${evalRes.reason}${aiNote ? ` · AI复核: ${aiNote}` : ''}`,
            reason: [
              evalRes.indicatorsText ? `指标：${evalRes.indicatorsText}` : '',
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
        paperAction,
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
  const guarded = acct.positions.filter((p) => p.stopLoss || p.takeProfit);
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
        seen.set(k, { price: last.close, provider: res.provider });
      }
    } catch {
      // ignore transient quote error
    }
  }

  for (const pos of guarded) {
    const info = seen.get(`${pos.market}:${pos.symbol}`);
    if (!info) continue;
    const px = info.price;
    let triggerReason = '';
    if (pos.side === 'long') {
      if (pos.stopLoss && px <= pos.stopLoss) triggerReason = '7×24 触发硬止损';
      else if (pos.takeProfit && px >= pos.takeProfit) triggerReason = '7×24 触发目标止盈';
    } else {
      if (pos.stopLoss && px >= pos.stopLoss) triggerReason = '7×24 触发空单止损';
      else if (pos.takeProfit && px <= pos.takeProfit) triggerReason = '7×24 触发空单止盈';
    }
    if (!triggerReason) continue;

    const { account: nextAcct, closed } = closePaperPositionOnAccount(
      currentAcct,
      pos.id,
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
