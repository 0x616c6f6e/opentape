import crypto from 'node:crypto';

/**
 * Zero-dependency signed REST client for Bybit v5, OKX v5, and Gate.io v4.
 * Supports both Testnet/Demo and Live endpoints with strict per-order notional caps.
 */

function toIsoTimestamp() {
  return new Date().toISOString();
}

function hmacHex(alg, secret, payload) {
  return crypto.createHmac(alg, secret).update(payload).digest('hex');
}

function hmacBase64(alg, secret, payload) {
  return crypto.createHmac(alg, secret).update(payload).digest('base64');
}

function sha512Hex(payload) {
  return crypto.createHash('sha512').update(payload).digest('hex');
}

export function buildExchangeSignedRequest({
  exchangeId,
  apiKey,
  apiSecret,
  passphrase = '',
  testnet = true,
  method = 'GET',
  path,
  query = '',
  bodyObj = null,
}) {
  const ex = String(exchangeId || 'bybit').toLowerCase();
  const upperMethod = method.toUpperCase();
  const bodyStr = bodyObj ? JSON.stringify(bodyObj) : '';
  const cleanQuery = query ? query.replace(/^\?/, '') : '';

  if (ex === 'binance') {
    const host = testnet ? 'https://testnet.binancefuture.com' : 'https://fapi.binance.com';
    const ts = String(Date.now());
    const params = new URLSearchParams(cleanQuery);
    if (bodyObj && typeof bodyObj === 'object') {
      for (const [k, v] of Object.entries(bodyObj)) {
        if (v !== undefined && v !== null && v !== '') {
          params.set(k, String(v));
        }
      }
    }
    params.set('recvWindow', '5000');
    params.set('timestamp', ts);
    const qs = params.toString();
    const sign = hmacHex('sha256', apiSecret, qs);
    const url = `${host}${path}?${qs}&signature=${sign}`;
    return {
      url,
      method: upperMethod,
      body: undefined,
      headers: {
        'X-MBX-APIKEY': apiKey,
        Accept: 'application/json',
      },
    };
  }

  if (ex === 'bybit') {
    const host = testnet ? 'https://api-testnet.bybit.com' : 'https://api.bybit.com';
    const ts = String(Date.now());
    const recvWindow = '5000';
    const preSign =
      upperMethod === 'GET'
        ? `${ts}${apiKey}${recvWindow}${cleanQuery}`
        : `${ts}${apiKey}${recvWindow}${bodyStr}`;
    const sign = hmacHex('sha256', apiSecret, preSign);
    const url = `${host}${path}${cleanQuery ? `?${cleanQuery}` : ''}`;
    return {
      url,
      method: upperMethod,
      body: bodyStr || undefined,
      headers: {
        'X-BAPI-API-KEY': apiKey,
        'X-BAPI-TIMESTAMP': ts,
        'X-BAPI-RECV-WINDOW': recvWindow,
        'X-BAPI-SIGN': sign,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
    };
  }

  if (ex === 'okx') {
    const host = 'https://www.okx.com';
    const ts = toIsoTimestamp();
    const requestPath = `${path}${cleanQuery ? `?${cleanQuery}` : ''}`;
    const preSign = `${ts}${upperMethod}${requestPath}${bodyStr}`;
    const sign = hmacBase64('sha256', apiSecret, preSign);
    const headers = {
      'OK-ACCESS-KEY': apiKey,
      'OK-ACCESS-SIGN': sign,
      'OK-ACCESS-TIMESTAMP': ts,
      'OK-ACCESS-PASSPHRASE': passphrase,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (testnet) {
      headers['x-simulated-trading'] = '1';
    }
    return {
      url: `${host}${requestPath}`,
      method: upperMethod,
      body: bodyStr || undefined,
      headers,
    };
  }

  if (ex === 'gate') {
    const host = testnet ? 'https://fx-api-testnet.gateio.ws' : 'https://api.gateio.ws';
    const ts = String(Math.floor(Date.now() / 1000));
    const hashedPayload = sha512Hex(bodyStr);
    const preSign = `${upperMethod}\n${path}\n${cleanQuery}\n${hashedPayload}\n${ts}`;
    const sign = hmacHex('sha512', apiSecret, preSign);
    const url = `${host}${path}${cleanQuery ? `?${cleanQuery}` : ''}`;
    return {
      url,
      method: upperMethod,
      body: bodyStr || undefined,
      headers: {
        KEY: apiKey,
        Timestamp: ts,
        SIGN: sign,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
    };
  }

  throw new Error(`不支持的交易所: ${exchangeId}`);
}

async function sendSignedExchangeRequest(reqSpec, httpRequestFn) {
  const res = await httpRequestFn(reqSpec.url, {
    method: reqSpec.method,
    headers: reqSpec.headers,
    body: reqSpec.body,
    timeoutMs: 12000,
  });
  let json = {};
  try {
    json = JSON.parse(res.text || '{}');
  } catch {
    // non-json
  }
  if (res.status < 200 || res.status >= 300) {
    const msg = json?.retMsg || json?.msg || json?.message || json?.label || res.text.slice(0, 200);
    throw new Error(`交易所返回 HTTP ${res.status}: ${msg}`);
  }
  return json;
}

function normalizePerpSymbol(exchangeId, rawSymbol) {
  const clean = String(rawSymbol || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const base = clean.endsWith('USDT') ? clean.slice(0, -4) : clean;
  if (exchangeId === 'okx') return `${base}-USDT-SWAP`;
  if (exchangeId === 'gate') return `${base}_USDT`;
  return `${base}USDT`;
}

const binanceExchangeInfoCache = {
  live: { ts: 0, map: new Map() },
  testnet: { ts: 0, map: new Map() },
};

function countStepDecimals(stepStr) {
  const s = String(stepStr || '').trim();
  if (!s.includes('.')) return 0;
  const trimmed = s.replace(/0+$/, '');
  const dot = trimmed.indexOf('.');
  return dot === -1 ? 0 : Math.max(0, trimmed.length - dot - 1);
}

export function formatByStep(value, stepSize, maxPrecision) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '0';
  const step = Number(stepSize);
  const stepDec = step > 0 ? countStepDecimals(stepSize) : null;
  const prec =
    stepDec !== null && Number.isFinite(maxPrecision)
      ? Math.min(stepDec, maxPrecision)
      : stepDec !== null
      ? stepDec
      : Number.isFinite(maxPrecision)
      ? maxPrecision
      : 3;
  const quantized = step > 0 ? Math.floor((num + 1e-12) / step) * step : num;
  return Number(quantized.toFixed(prec)).toFixed(prec);
}

async function getBinanceSymbolRules(symbol, testnet, httpRequestFn) {
  const bucket = testnet ? binanceExchangeInfoCache.testnet : binanceExchangeInfoCache.live;
  const now = Date.now();
  if (bucket.map.size > 0 && now - bucket.ts < 30 * 60 * 1000) {
    return bucket.map.get(symbol) || null;
  }
  const host = testnet ? 'https://testnet.binancefuture.com' : 'https://fapi.binance.com';
  try {
    const res = await httpRequestFn(`${host}/fapi/v1/exchangeInfo`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      timeoutMs: 10000,
    });
    if (res.status >= 200 && res.status < 300) {
      const json = JSON.parse(res.text || '{}');
      const nextMap = new Map();
      for (const sym of json?.symbols || []) {
        if (!sym?.symbol) continue;
        const filters = Array.isArray(sym.filters) ? sym.filters : [];
        const lot =
          filters.find((f) => f.filterType === 'MARKET_LOT_SIZE') ||
          filters.find((f) => f.filterType === 'LOT_SIZE');
        const priceFilter = filters.find((f) => f.filterType === 'PRICE_FILTER');
        const minNotionalFilter = filters.find((f) => f.filterType === 'MIN_NOTIONAL');
        nextMap.set(sym.symbol, {
          quantityPrecision: Number(sym.quantityPrecision),
          pricePrecision: Number(sym.pricePrecision),
          stepSize: lot?.stepSize || '',
          minQty: parseFloat(lot?.minQty) || 0,
          tickSize: priceFilter?.tickSize || '',
          minNotional: parseFloat(minNotionalFilter?.notional) || 0,
        });
      }
      if (nextMap.size > 0) {
        bucket.ts = now;
        bucket.map = nextMap;
      }
    }
  } catch {
    // Fallback to safe defaults if exchangeInfo temporarily unreachable
  }
  return bucket.map.get(symbol) || null;
}

export async function fetchExchangeAccountSnapshot(opts, httpRequestFn) {
  const { exchangeId = 'bybit', apiKey, apiSecret, passphrase = '', testnet = true } = opts;
  if (!apiKey || !apiSecret) {
    throw new Error('请先在「实盘桥接」中加密保存交易所 API Key 与 Secret');
  }
  const ex = String(exchangeId).toLowerCase();

  if (ex === 'binance') {
    const [acctJson, posJson, incJson] = await Promise.all([
      sendSignedExchangeRequest(
        buildExchangeSignedRequest({
          exchangeId: 'binance',
          apiKey,
          apiSecret,
          testnet,
          method: 'GET',
          path: '/fapi/v2/account',
        }),
        httpRequestFn
      ),
      sendSignedExchangeRequest(
        buildExchangeSignedRequest({
          exchangeId: 'binance',
          apiKey,
          apiSecret,
          testnet,
          method: 'GET',
          path: '/fapi/v2/positionRisk',
        }),
        httpRequestFn
      ),
      sendSignedExchangeRequest(
        buildExchangeSignedRequest({
          exchangeId: 'binance',
          apiKey,
          apiSecret,
          testnet,
          method: 'GET',
          path: '/fapi/v1/income',
          query: 'incomeType=REALIZED_PNL&limit=30',
        }),
        httpRequestFn
      ).catch(() => []),
    ]);

    const totalEquity = parseFloat(acctJson.totalMarginBalance || acctJson.totalWalletBalance) || 0;
    const availableUsd = parseFloat(acctJson.availableBalance) || 0;
    const unrealizedPnl = parseFloat(acctJson.totalUnrealizedProfit) || 0;

    const positions = (Array.isArray(posJson) ? posJson : [])
      .filter((p) => Math.abs(parseFloat(p.positionAmt)) > 0)
      .map((p) => {
        const amt = parseFloat(p.positionAmt) || 0;
        return {
          symbol: p.symbol,
          side: amt < 0 ? 'short' : 'long',
          qty: Math.abs(amt),
          entryPrice: parseFloat(p.entryPrice) || 0,
          markPrice: parseFloat(p.markPrice) || 0,
          liquidationPrice: parseFloat(p.liquidationPrice) || undefined,
          unrealizedPnl: parseFloat(p.unRealizedProfit) || 0,
          leverage: parseFloat(p.leverage) || 1,
        };
      });

    const recentFills = (Array.isArray(incJson) ? incJson : [])
      .reverse()
      .map((f) => ({
        symbol: f.symbol || 'CRYPTO',
        side: 'long',
        entryPrice: 0,
        exitPrice: 0,
        qty: 0,
        pnl: parseFloat(f.income) || 0,
        pnlPct: 0,
        timestamp: Number(f.time) || Date.now(),
        reason: f.info || 'Binance Realized PnL',
      }));

    return {
      exchangeId: 'binance',
      testnet,
      totalEquity,
      availableUsd,
      unrealizedPnl,
      positions,
      recentFills,
      syncedAt: Math.floor(Date.now() / 1000),
    };
  }

  if (ex === 'bybit') {
    const [balJson, posJson, pnlJson] = await Promise.all([
      sendSignedExchangeRequest(
        buildExchangeSignedRequest({
          exchangeId: 'bybit',
          apiKey,
          apiSecret,
          testnet,
          method: 'GET',
          path: '/v5/account/wallet-balance',
          query: 'accountType=UNIFIED',
        }),
        httpRequestFn
      ),
      sendSignedExchangeRequest(
        buildExchangeSignedRequest({
          exchangeId: 'bybit',
          apiKey,
          apiSecret,
          testnet,
          method: 'GET',
          path: '/v5/position/list',
          query: 'category=linear&settleCoin=USDT',
        }),
        httpRequestFn
      ),
      sendSignedExchangeRequest(
        buildExchangeSignedRequest({
          exchangeId: 'bybit',
          apiKey,
          apiSecret,
          testnet,
          method: 'GET',
          path: '/v5/position/closed-pnl',
          query: 'category=linear&limit=30',
        }),
        httpRequestFn
      ),
    ]);

    if (balJson.retCode !== 0) throw new Error(balJson.retMsg || 'Bybit 余额查询失败');
    const acct = balJson?.result?.list?.[0] || {};
    const totalEquity = parseFloat(acct.totalEquity || acct.totalWalletBalance) || 0;
    const availableUsd = parseFloat(acct.totalAvailableBalance) || 0;
    const unrealizedPnl = parseFloat(acct.totalPerpUPL) || 0;

    const positions = (posJson?.result?.list || [])
      .filter((p) => parseFloat(p.size) > 0)
      .map((p) => ({
        symbol: p.symbol,
        side: String(p.side).toLowerCase() === 'sell' ? 'short' : 'long',
        qty: parseFloat(p.size) || 0,
        entryPrice: parseFloat(p.avgPrice) || 0,
        markPrice: parseFloat(p.markPrice) || 0,
        liquidationPrice: parseFloat(p.liqPrice) || undefined,
        unrealizedPnl: parseFloat(p.unrealisedPnl) || 0,
        leverage: parseFloat(p.leverage) || 1,
        stopLoss: parseFloat(p.stopLoss) || undefined,
        takeProfit: parseFloat(p.takeProfit) || undefined,
      }));

    const recentFills = (pnlJson?.result?.list || []).map((f) => ({
      symbol: f.symbol,
      side: String(f.side).toLowerCase() === 'buy' ? 'short' : 'long',
      entryPrice: parseFloat(f.avgEntryPrice) || 0,
      exitPrice: parseFloat(f.avgExitPrice) || 0,
      qty: parseFloat(f.closedSize) || 0,
      pnl: parseFloat(f.closedPnl) || 0,
      pnlPct:
        parseFloat(f.avgEntryPrice) > 0 && parseFloat(f.closedSize) > 0
          ? (parseFloat(f.closedPnl) / (parseFloat(f.avgEntryPrice) * parseFloat(f.closedSize))) * 100
          : 0,
      timestamp: Number(f.updatedTime) || Date.now(),
      reason: f.orderType || 'Bybit',
    }));

    return {
      exchangeId: 'bybit',
      testnet,
      totalEquity,
      availableUsd,
      unrealizedPnl,
      positions,
      recentFills,
      syncedAt: Math.floor(Date.now() / 1000),
    };
  }

  if (ex === 'okx') {
    if (!passphrase) throw new Error('OKX API 需要同时填写 Passphrase');
    const [balJson, posJson, histJson] = await Promise.all([
      sendSignedExchangeRequest(
        buildExchangeSignedRequest({
          exchangeId: 'okx',
          apiKey,
          apiSecret,
          passphrase,
          testnet,
          method: 'GET',
          path: '/api/v5/account/balance',
          query: 'ccy=USDT',
        }),
        httpRequestFn
      ),
      sendSignedExchangeRequest(
        buildExchangeSignedRequest({
          exchangeId: 'okx',
          apiKey,
          apiSecret,
          passphrase,
          testnet,
          method: 'GET',
          path: '/api/v5/account/positions',
          query: 'instType=SWAP',
        }),
        httpRequestFn
      ),
      sendSignedExchangeRequest(
        buildExchangeSignedRequest({
          exchangeId: 'okx',
          apiKey,
          apiSecret,
          passphrase,
          testnet,
          method: 'GET',
          path: '/api/v5/account/positions-history',
          query: 'instType=SWAP&limit=30',
        }),
        httpRequestFn
      ),
    ]);

    if (balJson.code !== '0') throw new Error(balJson.msg || 'OKX 余额查询失败');
    const balNode = balJson?.data?.[0] || {};
    const usdtDetail = balNode?.details?.[0] || {};
    const totalEquity = parseFloat(balNode.totalEq || usdtDetail.eq) || 0;
    const availableUsd = parseFloat(usdtDetail.availBal || usdtDetail.availEq) || 0;
    const unrealizedPnl = parseFloat(usdtDetail.upl) || 0;

    const positions = (posJson?.data || [])
      .filter((p) => Math.abs(parseFloat(p.pos)) > 0)
      .map((p) => {
        const posNum = parseFloat(p.pos) || 0;
        const sym = String(p.instId || '').replace(/-USDT-SWAP$/i, 'USDT');
        return {
          symbol: sym,
          side: p.posSide === 'short' || posNum < 0 ? 'short' : 'long',
          qty: Math.abs(posNum),
          entryPrice: parseFloat(p.avgPx) || 0,
          markPrice: parseFloat(p.markPx) || 0,
          liquidationPrice: parseFloat(p.liqPx) || undefined,
          unrealizedPnl: parseFloat(p.upl) || 0,
          leverage: parseFloat(p.lever) || 1,
        };
      });

    const recentFills = (histJson?.data || []).map((f) => ({
      symbol: String(f.instId || '').replace(/-USDT-SWAP$/i, 'USDT'),
      side: f.direction === 'short' ? 'short' : 'long',
      entryPrice: parseFloat(f.openAvgPx) || 0,
      exitPrice: parseFloat(f.closeAvgPx) || 0,
      qty: Math.abs(parseFloat(f.closeTotalPos) || 0),
      pnl: parseFloat(f.realizedPnl || f.pnl) || 0,
      pnlPct: (parseFloat(f.pnlRatio) || 0) * 100,
      timestamp: Number(f.uTime) || Date.now(),
      reason: 'OKX',
    }));

    return {
      exchangeId: 'okx',
      testnet,
      totalEquity,
      availableUsd,
      unrealizedPnl,
      positions,
      recentFills,
      syncedAt: Math.floor(Date.now() / 1000),
    };
  }

  // Gate.io USDT Futures
  const [acctJson, posJson] = await Promise.all([
    sendSignedExchangeRequest(
      buildExchangeSignedRequest({
        exchangeId: 'gate',
        apiKey,
        apiSecret,
        testnet,
        method: 'GET',
        path: '/api/v4/futures/usdt/accounts',
      }),
      httpRequestFn
    ),
    sendSignedExchangeRequest(
      buildExchangeSignedRequest({
        exchangeId: 'gate',
        apiKey,
        apiSecret,
        testnet,
        method: 'GET',
        path: '/api/v4/futures/usdt/positions',
      }),
      httpRequestFn
    ),
  ]);

  const totalEquity = parseFloat(acctJson.total) || 0;
  const availableUsd = parseFloat(acctJson.available) || 0;
  const unrealizedPnl = parseFloat(acctJson.unrealised_pnl) || 0;
  const positions = (Array.isArray(posJson) ? posJson : [])
    .filter((p) => Number(p.size) !== 0)
    .map((p) => ({
      symbol: String(p.contract || '').replace('_USDT', 'USDT'),
      side: Number(p.size) < 0 ? 'short' : 'long',
      qty: Math.abs(Number(p.size)),
      entryPrice: parseFloat(p.entry_price) || 0,
      markPrice: parseFloat(p.mark_price) || 0,
      liquidationPrice: parseFloat(p.liq_price) || undefined,
      unrealizedPnl: parseFloat(p.unrealised_pnl) || 0,
      leverage: parseFloat(p.leverage) || 1,
    }));

  return {
    exchangeId: 'gate',
    testnet,
    totalEquity,
    availableUsd,
    unrealizedPnl,
    positions,
    recentFills: [],
    syncedAt: Math.floor(Date.now() / 1000),
  };
}

export async function setExchangeLeverageAndMargin(opts, httpRequestFn) {
  const {
    exchangeId = 'binance',
    apiKey,
    apiSecret,
    passphrase = '',
    testnet = true,
    symbol,
    leverage = 5,
    marginMode = 'isolated',
  } = opts;
  const ex = String(exchangeId).toLowerCase();
  const inst = normalizePerpSymbol(ex, symbol);
  const lev = Math.max(1, Math.min(20, Math.round(Number(leverage) || 1)));
  const isCross = marginMode === 'cross';

  if (ex === 'binance') {
    await sendSignedExchangeRequest(
      buildExchangeSignedRequest({
        exchangeId: 'binance',
        apiKey,
        apiSecret,
        testnet,
        method: 'POST',
        path: '/fapi/v1/marginType',
        bodyObj: { symbol: inst, marginType: isCross ? 'CROSSED' : 'ISOLATED' },
      }),
      httpRequestFn
    ).catch(() => null); // Binance returns -4046 if already in target marginType

    await sendSignedExchangeRequest(
      buildExchangeSignedRequest({
        exchangeId: 'binance',
        apiKey,
        apiSecret,
        testnet,
        method: 'POST',
        path: '/fapi/v1/leverage',
        bodyObj: { symbol: inst, leverage: lev },
      }),
      httpRequestFn
    ).catch(() => null);
    return;
  }

  if (ex === 'bybit') {
    await sendSignedExchangeRequest(
      buildExchangeSignedRequest({
        exchangeId: 'bybit',
        apiKey,
        apiSecret,
        testnet,
        method: 'POST',
        path: '/v5/position/switch-isolated',
        bodyObj: {
          category: 'linear',
          symbol: inst,
          tradeMode: isCross ? 0 : 1,
          buyLeverage: String(lev),
          sellLeverage: String(lev),
        },
      }),
      httpRequestFn
    ).catch(() => null);

    await sendSignedExchangeRequest(
      buildExchangeSignedRequest({
        exchangeId: 'bybit',
        apiKey,
        apiSecret,
        testnet,
        method: 'POST',
        path: '/v5/position/set-leverage',
        bodyObj: {
          category: 'linear',
          symbol: inst,
          buyLeverage: String(lev),
          sellLeverage: String(lev),
        },
      }),
      httpRequestFn
    ).catch(() => null);
    return;
  }

  if (ex === 'okx') {
    await sendSignedExchangeRequest(
      buildExchangeSignedRequest({
        exchangeId: 'okx',
        apiKey,
        apiSecret,
        passphrase,
        testnet,
        method: 'POST',
        path: '/api/v5/account/set-leverage',
        bodyObj: {
          instId: inst,
          lever: String(lev),
          mgnMode: isCross ? 'cross' : 'isolated',
        },
      }),
      httpRequestFn
    ).catch(() => null);
    return;
  }

  if (ex === 'gate') {
    await sendSignedExchangeRequest(
      buildExchangeSignedRequest({
        exchangeId: 'gate',
        apiKey,
        apiSecret,
        testnet,
        method: 'POST',
        path: `/api/v4/futures/usdt/positions/${encodeURIComponent(inst)}/leverage`,
        query: isCross ? `leverage=0&cross_leverage_limit=${lev}` : `leverage=${lev}`,
      }),
      httpRequestFn
    ).catch(() => null);
  }
}

export async function placeCappedExchangeOrder(opts, httpRequestFn) {
  const {
    exchangeId = 'bybit',
    apiKey,
    apiSecret,
    passphrase = '',
    testnet = true,
    symbol,
    side,
    notionalUsd,
    maxOrderUsd = 100,
    referencePrice,
    orderType = 'market',
    limitPrice = 0,
    leverage = 5,
    marginMode = 'isolated',
    stopLoss,
    takeProfit,
  } = opts;

  if (!apiKey || !apiSecret) {
    throw new Error('请先加密保存交易所 API Key 与 Secret');
  }
  const usd = Number(notionalUsd) || 0;
  const cap = Math.max(5, Number(maxOrderUsd) || 100);
  if (usd <= 0) throw new Error('下单金额必须大于 0');
  if (usd > cap) {
    throw new Error(`合约名义价值 $${usd} 超过单笔风控上限 $${cap}，已被服务端强制拦截`);
  }
  const isLimit = orderType === 'limit';
  const execRefPx = isLimit && Number(limitPrice) > 0 ? Number(limitPrice) : Number(referencePrice);
  if (!Number.isFinite(execRefPx) || execRefPx <= 0) {
    throw new Error(isLimit ? '请输入有效的限价委托价格' : '缺少有效参考价格，无法换算下单数量');
  }

  const ex = String(exchangeId).toLowerCase();
  const inst = normalizePerpSymbol(ex, symbol);
  const lev = Math.max(1, Math.min(20, Math.round(Number(leverage) || 1)));
  const rawQty = usd / execRefPx;
  const qtyStr = rawQty >= 10 ? rawQty.toFixed(1) : rawQty >= 1 ? rawQty.toFixed(2) : rawQty.toFixed(4);
  const limitPxStr = execRefPx >= 100 ? execRefPx.toFixed(2) : execRefPx >= 1 ? execRefPx.toFixed(4) : execRefPx.toFixed(6);

  // Best-effort sync of leverage & margin mode before placing contract order
  await setExchangeLeverageAndMargin(
    { exchangeId: ex, apiKey, apiSecret, passphrase, testnet, symbol: inst, leverage: lev, marginMode },
    httpRequestFn
  );

  if (ex === 'binance') {
    const rules = await getBinanceSymbolRules(inst, testnet, httpRequestFn);
    const binanceQtyStr = rules
      ? formatByStep(rawQty, rules.stepSize, rules.quantityPrecision)
      : formatByStep(rawQty, rawQty >= 1 ? '0.01' : '0.001', rawQty >= 1 ? 2 : 3);
    const finalQty = Number(binanceQtyStr);
    if (!Number.isFinite(finalQty) || finalQty <= 0 || (rules?.minQty && finalQty < rules.minQty)) {
      const minNeedUsd = rules?.minQty ? Math.ceil(rules.minQty * execRefPx) : 0;
      throw new Error(
        `下单数量 ${binanceQtyStr} 低于币安 ${inst} 最小下单量 (${rules?.minQty || 'minQty'}${
          minNeedUsd > 0 ? `，约需 $${minNeedUsd}` : ''
        })，请适当调高名义金额`
      );
    }
    if (rules?.minNotional && finalQty * execRefPx < rules.minNotional * 0.99) {
      throw new Error(
        `合约名义价值 $${(finalQty * execRefPx).toFixed(2)} 低于币安 ${inst} 最小名义门槛 ($${
          rules.minNotional
        })，请将名义金额调至 ≥ $${Math.ceil(rules.minNotional)}`
      );
    }
    const fmtBinPx = (px) =>
      rules
        ? formatByStep(px, rules.tickSize, rules.pricePrecision)
        : Number(px.toFixed(px >= 100 ? 1 : px >= 1 ? 3 : 5)).toString();

    const orderSide = side === 'short' ? 'SELL' : 'BUY';
    const closeSide = side === 'short' ? 'BUY' : 'SELL';
    const orderBody = isLimit
      ? {
          symbol: inst,
          side: orderSide,
          type: 'LIMIT',
          timeInForce: 'GTC',
          price: fmtBinPx(execRefPx),
          quantity: binanceQtyStr,
        }
      : {
          symbol: inst,
          side: orderSide,
          type: 'MARKET',
          quantity: binanceQtyStr,
        };
    const resp = await sendSignedExchangeRequest(
      buildExchangeSignedRequest({
        exchangeId: 'binance',
        apiKey,
        apiSecret,
        testnet,
        method: 'POST',
        path: '/fapi/v1/order',
        bodyObj: orderBody,
      }),
      httpRequestFn
    );

    const warnings = [];
    if (stopLoss > 0) {
      try {
        await sendSignedExchangeRequest(
          buildExchangeSignedRequest({
            exchangeId: 'binance',
            apiKey,
            apiSecret,
            testnet,
            method: 'POST',
            path: '/fapi/v1/order',
            bodyObj: {
              symbol: inst,
              side: closeSide,
              type: 'STOP_MARKET',
              stopPrice: fmtBinPx(stopLoss),
              closePosition: 'true',
            },
          }),
          httpRequestFn
        );
      } catch (err) {
        warnings.push(`止损单挂单提示: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (takeProfit > 0) {
      try {
        await sendSignedExchangeRequest(
          buildExchangeSignedRequest({
            exchangeId: 'binance',
            apiKey,
            apiSecret,
            testnet,
            method: 'POST',
            path: '/fapi/v1/order',
            bodyObj: {
              symbol: inst,
              side: closeSide,
              type: 'TAKE_PROFIT_MARKET',
              stopPrice: fmtBinPx(takeProfit),
              closePosition: 'true',
            },
          }),
          httpRequestFn
        );
      } catch (err) {
        warnings.push(`止盈单挂单提示: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return {
      ok: true,
      exchangeId: 'binance',
      testnet,
      orderId: String(resp?.orderId || ''),
      symbol: inst,
      side,
      orderType: isLimit ? 'limit' : 'market',
      leverage: lev,
      marginMode,
      qty: binanceQtyStr,
      notionalUsd: usd,
      ...(warnings.length > 0 ? { warning: warnings.join(' | ') } : {}),
    };
  }

  if (ex === 'bybit') {
    const body = {
      category: 'linear',
      symbol: inst,
      side: side === 'short' ? 'Sell' : 'Buy',
      orderType: isLimit ? 'Limit' : 'Market',
      qty: qtyStr,
      ...(isLimit ? { price: limitPxStr, timeInForce: 'GTC' } : {}),
      ...(stopLoss > 0 ? { stopLoss: String(Number(stopLoss.toFixed(4))) } : {}),
      ...(takeProfit > 0 ? { takeProfit: String(Number(takeProfit.toFixed(4))) } : {}),
    };
    const resp = await sendSignedExchangeRequest(
      buildExchangeSignedRequest({
        exchangeId: 'bybit',
        apiKey,
        apiSecret,
        testnet,
        method: 'POST',
        path: '/v5/order/create',
        bodyObj: body,
      }),
      httpRequestFn
    );
    if (resp.retCode !== 0) throw new Error(resp.retMsg || 'Bybit 下单失败');
    return {
      ok: true,
      exchangeId: 'bybit',
      testnet,
      orderId: resp?.result?.orderId || '',
      symbol: inst,
      side,
      orderType: isLimit ? 'limit' : 'market',
      leverage: lev,
      marginMode,
      qty: qtyStr,
      notionalUsd: usd,
    };
  }

  if (ex === 'okx') {
    if (!passphrase) throw new Error('OKX 下单需要 Passphrase');
    const body = {
      instId: inst,
      tdMode: marginMode === 'cross' ? 'cross' : 'isolated',
      side: side === 'short' ? 'sell' : 'buy',
      ordType: isLimit ? 'limit' : 'market',
      ...(isLimit ? { px: limitPxStr } : {}),
      sz: String(Math.max(1, Math.round(rawQty))),
    };
    const resp = await sendSignedExchangeRequest(
      buildExchangeSignedRequest({
        exchangeId: 'okx',
        apiKey,
        apiSecret,
        passphrase,
        testnet,
        method: 'POST',
        path: '/api/v5/trade/order',
        bodyObj: body,
      }),
      httpRequestFn
    );
    if (resp.code !== '0') {
      throw new Error(resp?.data?.[0]?.sMsg || resp.msg || 'OKX 下单失败');
    }
    return {
      ok: true,
      exchangeId: 'okx',
      testnet,
      orderId: resp?.data?.[0]?.ordId || '',
      symbol: inst,
      side,
      orderType: isLimit ? 'limit' : 'market',
      leverage: lev,
      marginMode,
      qty: body.sz,
      notionalUsd: usd,
    };
  }

  // Gate.io USDT Futures
  const contracts = Math.max(1, Math.round(rawQty));
  const body = {
    contract: inst,
    size: side === 'short' ? -contracts : contracts,
    price: isLimit ? limitPxStr : '0',
    tif: isLimit ? 'gtc' : 'ioc',
  };
  const resp = await sendSignedExchangeRequest(
    buildExchangeSignedRequest({
      exchangeId: 'gate',
      apiKey,
      apiSecret,
      testnet,
      method: 'POST',
      path: '/api/v4/futures/usdt/orders',
      bodyObj: body,
    }),
    httpRequestFn
  );
  return {
    ok: true,
    exchangeId: 'gate',
    testnet,
    orderId: String(resp?.id || ''),
    symbol: inst,
    side,
    orderType: isLimit ? 'limit' : 'market',
    leverage: lev,
    marginMode,
    qty: String(contracts),
    notionalUsd: usd,
  };
}

export async function closeExchangePosition(opts, httpRequestFn) {
  const {
    exchangeId = 'binance',
    apiKey,
    apiSecret,
    passphrase = '',
    testnet = true,
    symbol,
    side,
    qty,
  } = opts;
  if (!apiKey || !apiSecret) {
    throw new Error('请先加密保存交易所 API Key 与 Secret');
  }
  const ex = String(exchangeId).toLowerCase();
  const inst = normalizePerpSymbol(ex, symbol);
  const absQty = Math.abs(Number(qty) || 0);
  if (absQty <= 0) throw new Error('平仓数量无效');

  if (ex === 'binance') {
    const resp = await sendSignedExchangeRequest(
      buildExchangeSignedRequest({
        exchangeId: 'binance',
        apiKey,
        apiSecret,
        testnet,
        method: 'POST',
        path: '/fapi/v1/order',
        bodyObj: {
          symbol: inst,
          side: side === 'short' ? 'BUY' : 'SELL',
          type: 'MARKET',
          quantity: String(absQty),
          reduceOnly: 'true',
        },
      }),
      httpRequestFn
    );
    return { ok: true, exchangeId: 'binance', orderId: String(resp?.orderId || ''), symbol: inst };
  }

  if (ex === 'bybit') {
    const resp = await sendSignedExchangeRequest(
      buildExchangeSignedRequest({
        exchangeId: 'bybit',
        apiKey,
        apiSecret,
        testnet,
        method: 'POST',
        path: '/v5/order/create',
        bodyObj: {
          category: 'linear',
          symbol: inst,
          side: side === 'short' ? 'Buy' : 'Sell',
          orderType: 'Market',
          qty: String(absQty),
          reduceOnly: true,
        },
      }),
      httpRequestFn
    );
    if (resp.retCode !== 0) throw new Error(resp.retMsg || 'Bybit 平仓失败');
    return { ok: true, exchangeId: 'bybit', orderId: resp?.result?.orderId || '', symbol: inst };
  }

  if (ex === 'okx') {
    if (!passphrase) throw new Error('OKX 平仓需要 Passphrase');
    const resp = await sendSignedExchangeRequest(
      buildExchangeSignedRequest({
        exchangeId: 'okx',
        apiKey,
        apiSecret,
        passphrase,
        testnet,
        method: 'POST',
        path: '/api/v5/trade/close-position',
        bodyObj: {
          instId: inst,
          mgnMode: 'isolated',
          autoCxl: true,
        },
      }),
      httpRequestFn
    );
    if (resp.code !== '0') throw new Error(resp.msg || 'OKX 平仓失败');
    return { ok: true, exchangeId: 'okx', orderId: 'closed', symbol: inst };
  }

  // Gate.io USDT Futures reduce-only close
  const resp = await sendSignedExchangeRequest(
    buildExchangeSignedRequest({
      exchangeId: 'gate',
      apiKey,
      apiSecret,
      testnet,
      method: 'POST',
      path: '/api/v4/futures/usdt/orders',
      bodyObj: {
        contract: inst,
        size: 0,
        close: true,
        price: '0',
        tif: 'ioc',
      },
    }),
    httpRequestFn
  );
  return { ok: true, exchangeId: 'gate', orderId: String(resp?.id || ''), symbol: inst };
}
