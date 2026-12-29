import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import {
  clearSessionCookie,
  createOAuthStateCookie,
  getAuthenticatedUser,
  getGoogleConfig,
  isAuthEnforced,
  isGoogleConfigured,
  isGoogleEmailAllowed,
  resolvePublicOrigin,
  setSessionCookie,
  verifyAndClearOAuthState,
} from './auth.mjs';
import {
  getProviderApiKeyFromVault,
  getProviderChannelFromVault,
  getUserProxyConfig,
  isAllowedSecretField,
  loadUserVault,
  saveUserVault,
  toPublicVault,
  updateUserVault,
} from './userStore.mjs';
import {
  getDaemonRuntimeStats,
  runUserTasksNow,
  startStrategyDaemon,
} from './strategyDaemon.mjs';
import {
  evaluatePortfolioRiskGuard,
  normalizePaperAccount,
} from './strategyEngine.mjs';
import {
  closeExchangePosition,
  fetchExchangeAccountSnapshot,
  placeCappedExchangeOrder,
} from './exchangeBridge.mjs';
import {
  inspectMemeTokenByQuery,
  scanGoldenDogs,
} from './memeRadar.mjs';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Optional host-level proxy solely for Google OAuth handshake before a user logs in
function getServerOAuthProxy() {
  const url = (
    process.env.PROXY_URL ||
    process.env.HTTPS_PROXY ||
    process.env.HTTP_PROXY ||
    ''
  ).trim();
  return { enabled: Boolean(url), url };
}

function fetchThroughHttpProxy(
  targetUrl,
  proxyUrl,
  headers = {},
  timeoutMs = 8000,
  method = 'GET',
  body = undefined
) {
  return new Promise((resolve, reject) => {
    let target;
    let proxy;
    try {
      target = new URL(targetUrl);
      proxy = new URL(proxyUrl);
    } catch {
      return reject(new Error('代理地址格式无效，请使用如 http://127.0.0.1:7890'));
    }

    const proxyHost = proxy.hostname;
    const proxyPort = Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : 80);
    const proxyAuth =
      proxy.username || proxy.password
        ? `Basic ${Buffer.from(
            `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`
          ).toString('base64')}`
        : undefined;

    let settled = false;
    const done = (err, res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(res);
    };

    const timer = setTimeout(() => {
      done(new Error(`代理请求超时 (${timeoutMs}ms)`));
    }, timeoutMs);

    const bodyBuf = body ? Buffer.from(body, 'utf8') : undefined;

    if (target.protocol === 'http:') {
      const reqHeaders = {
        Host: target.host,
        'User-Agent': BROWSER_UA,
        ...headers,
      };
      if (bodyBuf) reqHeaders['Content-Length'] = String(bodyBuf.length);
      if (proxyAuth) reqHeaders['Proxy-Authorization'] = proxyAuth;

      const req = http.request(
        {
          host: proxyHost,
          port: proxyPort,
          method,
          path: target.href,
          headers: reqHeaders,
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
          res.on('end', () =>
            done(null, {
              status: res.statusCode ?? 500,
              text: Buffer.concat(chunks).toString('utf8'),
            })
          );
        }
      );
      req.on('error', (err) => done(new Error(`代理连接失败: ${err.message}`)));
      if (bodyBuf) req.write(bodyBuf);
      req.end();
      return;
    }

    const targetPort = Number(target.port) || 443;
    const connectHeaders = { Host: `${target.hostname}:${targetPort}` };
    if (proxyAuth) connectHeaders['Proxy-Authorization'] = proxyAuth;

    const connectReq = http.request({
      host: proxyHost,
      port: proxyPort,
      method: 'CONNECT',
      path: `${target.hostname}:${targetPort}`,
      headers: connectHeaders,
    });

    connectReq.on('connect', (connectRes, socket) => {
      if (connectRes.statusCode !== 200) {
        socket.destroy();
        return done(new Error(`代理 CONNECT 失败: HTTP ${connectRes.statusCode}`));
      }

      const tlsSocket = tls.connect({
        socket,
        servername: target.hostname,
      });

      const reqHeaders = {
        Host: target.host,
        'User-Agent': BROWSER_UA,
        Connection: 'close',
        ...headers,
      };
      if (bodyBuf) reqHeaders['Content-Length'] = String(bodyBuf.length);

      const req = https.request(
        {
          hostname: target.hostname,
          port: targetPort,
          path: `${target.pathname}${target.search}`,
          method,
          createConnection: () => tlsSocket,
          headers: reqHeaders,
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
          res.on('end', () =>
            done(null, {
              status: res.statusCode ?? 500,
              text: Buffer.concat(chunks).toString('utf8'),
            })
          );
        }
      );
      req.on('error', (err) => done(new Error(`代理隧道请求失败: ${err.message}`)));
      if (bodyBuf) req.write(bodyBuf);
      req.end();
    });

    connectReq.on('error', (err) => done(new Error(`无法连接到代理服务器: ${err.message}`)));
    connectReq.end();
  });
}

async function safePostBody(url, body, contentType, headers = {}, options = {}) {
  const { proxyCfg = { enabled: false, url: '' }, timeoutMs = 45000 } = options;
  const reqHeaders = {
    'Content-Type': contentType,
    Accept: 'application/json',
    ...headers,
  };

  if (proxyCfg.enabled && proxyCfg.url.trim()) {
    return fetchThroughHttpProxy(url, proxyCfg.url.trim(), reqHeaders, timeoutMs, 'POST', body);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'User-Agent': BROWSER_UA,
        ...reqHeaders,
      },
      body,
      signal: controller.signal,
    });
    return { status: res.status, text: await res.text() };
  } finally {
    clearTimeout(timer);
  }
}

async function safePostJson(url, payload, headers = {}, options = {}) {
  return safePostBody(url, JSON.stringify(payload), 'application/json', headers, options);
}

async function safeFetchText(url, headers = {}, options = {}) {
  const { retries = 1, proxyCfg = { enabled: false, url: '' }, timeoutMs = 8000 } = options;

  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      if (proxyCfg.enabled && proxyCfg.url.trim()) {
        const res = await fetchThroughHttpProxy(url, proxyCfg.url.trim(), headers, timeoutMs);
        if (res.status < 200 || res.status >= 300) {
          throw new Error(`HTTP ${res.status}`);
        }
        return res.text;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(url, {
          headers: {
            'User-Agent': BROWSER_UA,
            ...headers,
          },
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        return await res.text();
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error('Upstream request failed');
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function parseSinaJsonp(text) {
  const start = text.indexOf('([');
  const end = text.lastIndexOf('])');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Unexpected Sina JSONP format');
  }
  return JSON.parse(text.slice(start + 1, end + 1));
}

const nyFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

function nyWallClockToUnix(y, m, d, hh, mm, ss) {
  const guessMs = Date.UTC(y, m - 1, d, hh + 5, mm, ss);
  const parts = nyFormatter.formatToParts(new Date(guessMs));
  const get = (type) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const nyHour = get('hour') === 24 ? 0 : get('hour');
  const observedMs = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    nyHour,
    get('minute'),
    get('second')
  );
  const targetMs = Date.UTC(y, m - 1, d, hh, mm, ss);
  return Math.floor((guessMs + (targetMs - observedMs)) / 1000);
}

function parseSinaDateToUnix(str) {
  const [datePart, timePart] = str.trim().split(' ');
  const [y, m, d] = datePart.split('-').map(Number);
  if (!timePart) {
    return Math.floor(Date.UTC(y, m - 1, d) / 1000);
  }
  const [hh, mm, ss = 0] = timePart.split(':').map(Number);
  return nyWallClockToUnix(y, m, d, hh, mm, ss);
}

function sanitizeCandles(list) {
  const map = new Map();
  for (const c of list) {
    if (
      !Number.isFinite(c.time) ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close)
    ) {
      continue;
    }
    map.set(c.time, c);
  }
  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}

function aggregateByBucket(list, bucketSec) {
  const buckets = new Map();
  for (const c of list) {
    const b = Math.floor(c.time / bucketSec) * bucketSec;
    const prev = buckets.get(b);
    if (!prev) {
      buckets.set(b, { ...c, time: b });
    } else {
      prev.high = Math.max(prev.high, c.high);
      prev.low = Math.min(prev.low, c.low);
      prev.close = c.close;
      prev.volume += c.volume;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

function aggregateWeekly(daily) {
  const buckets = new Map();
  for (const c of daily) {
    const dt = new Date(c.time * 1000);
    const day = dt.getUTCDay();
    const diffToMon = (day + 6) % 7;
    const mondayUtc =
      Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate() - diffToMon) / 1000;
    const prev = buckets.get(mondayUtc);
    if (!prev) {
      buckets.set(mondayUtc, { ...c, time: mondayUtc });
    } else {
      prev.high = Math.max(prev.high, c.high);
      prev.low = Math.min(prev.low, c.low);
      prev.close = c.close;
      prev.volume += c.volume;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

async function fetchSinaUSKlines(symbol, tf, proxyCfg) {
  const clean = symbol.toUpperCase().replace(/-/g, '.');
  let url;
  if (tf === '1d' || tf === '1w') {
    url = `https://stock.finance.sina.com.cn/usstock/api/jsonp_v2.php/cb/US_MinKService.getDailyK?symbol=${encodeURIComponent(
      clean
    )}`;
  } else {
    const sinaType = tf === '1m' ? 1 : tf === '5m' ? 5 : tf === '15m' ? 15 : 60;
    url = `https://stock.finance.sina.com.cn/usstock/api/jsonp_v2.php/cb/US_MinKService.getMinK?symbol=${encodeURIComponent(
      clean
    )}&type=${sinaType}&___qn=3`;
  }

  const text = await safeFetchText(url, { Referer: 'https://finance.sina.com.cn/' }, { proxyCfg });
  const rows = parseSinaJsonp(text);
  let candles = sanitizeCandles(
    rows.map((r) => ({
      time: parseSinaDateToUnix(r.d),
      open: parseFloat(r.o),
      high: parseFloat(r.h),
      low: parseFloat(r.l),
      close: parseFloat(r.c),
      volume: parseFloat(r.v) || 0,
    }))
  );

  if (tf === '4h') candles = aggregateByBucket(candles, 14400);
  else if (tf === '1w') candles = aggregateWeekly(candles);
  if (candles.length > 500) candles = candles.slice(-500);
  if (candles.length === 0) throw new Error(`新浪美股未找到 ${symbol} 的 K 线数据`);
  return candles;
}

async function fetchTencentQuotes(symbols, proxyCfg) {
  const queryList = symbols.map((s) => `us${s.toUpperCase().replace(/-/g, '.')}`).join(',');
  const url = `https://qt.gtimg.cn/q=${encodeURIComponent(queryList)}`;
  const text = await safeFetchText(url, { Referer: 'https://gu.qq.com/' }, { proxyCfg });

  const tickers = {};
  for (const line of text.split('\n')) {
    const m = line.match(/v_us([A-Za-z0-9._-]+)="([^"]+)"/);
    if (!m) continue;
    const sym = m[1].toUpperCase();
    const f = m[2].split('~');
    const price = parseFloat(f[3]);
    if (!Number.isFinite(price) || price <= 0) continue;
    tickers[sym] = {
      symbol: sym,
      price,
      change24h: parseFloat(f[31]) || 0,
      changePercent24h: parseFloat(f[32]) || 0,
      high24h: parseFloat(f[33]) || price,
      low24h: parseFloat(f[34]) || price,
      volume24h: parseFloat(f[36]) || 0,
      quoteVolume24h: parseFloat(f[37]) || 0,
      txCode: f[2],
    };
  }
  return tickers;
}

async function fetchTencentDailyOrWeeklyKlines(symbol, tf, proxyCfg) {
  const quotes = await fetchTencentQuotes([symbol], proxyCfg);
  const txCode = quotes[symbol.toUpperCase()]?.txCode ?? `${symbol.toUpperCase()}.OQ`;
  const kind = tf === '1w' ? 'week' : 'day';
  const param = `us${txCode},${kind},,,400,qfq`;
  const url = `https://web.ifzq.gtimg.cn/appstock/app/usfqkline/get?param=${encodeURIComponent(param)}`;
  const text = await safeFetchText(url, { Referer: 'https://gu.qq.com/' }, { proxyCfg });
  const json = JSON.parse(text);
  const node = json?.data?.[`us${txCode}`];
  const rows = node?.[`qfq${kind}`] ?? node?.[kind] ?? [];
  const candles = sanitizeCandles(
    rows.map((r) => ({
      time: parseSinaDateToUnix(r[0]),
      open: parseFloat(r[1]),
      close: parseFloat(r[2]),
      high: parseFloat(r[3]),
      low: parseFloat(r[4]),
      volume: parseFloat(r[5]) || 0,
    }))
  );
  if (candles.length === 0) throw new Error(`腾讯美股未找到 ${symbol} 数据`);
  return candles;
}

async function fetchYahooUSKlines(symbol, tf, proxyCfg) {
  const map = {
    '1m': { interval: '1m', range: '5d' },
    '5m': { interval: '5m', range: '1mo' },
    '15m': { interval: '15m', range: '1mo' },
    '1h': { interval: '60m', range: '3mo' },
    '4h': { interval: '60m', range: '6mo', agg4h: true },
    '1d': { interval: '1d', range: '2y' },
    '1w': { interval: '1wk', range: '5y' },
  };
  const cfg = map[tf] ?? map['15m'];
  const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    symbol
  )}?interval=${cfg.interval}&range=${cfg.range}&includePrePost=false`;

  const text = await safeFetchText(url, { Accept: 'application/json' }, { retries: 0, proxyCfg });
  const json = JSON.parse(text);
  const result = json?.chart?.result?.[0];
  const timestamps = result?.timestamp ?? [];
  const quote = result?.indicators?.quote?.[0];
  if (!quote || timestamps.length === 0) throw new Error('Yahoo 返回空数据');

  const raw = [];
  for (let i = 0; i < timestamps.length; i++) {
    const o = quote.open?.[i];
    const h = quote.high?.[i];
    const l = quote.low?.[i];
    const c = quote.close?.[i];
    if (o == null || h == null || l == null || c == null) continue;
    raw.push({
      time: Math.floor(timestamps[i]),
      open: Number(o),
      high: Number(h),
      low: Number(l),
      close: Number(c),
      volume: Number(quote.volume?.[i]) || 0,
    });
  }
  let candles = sanitizeCandles(raw);
  if (cfg.agg4h) candles = aggregateByBucket(candles, 14400);
  if (candles.length === 0) throw new Error('Yahoo 无有效 K 线');
  return candles;
}

const BINANCE_REST_BASES = [
  'https://data-api.binance.vision/api/v3',
  'https://api.binance.com/api/v3',
];

const SYMBOL_ALIASES = {
  NVDA: ['nvda', 'nvidia', '英伟达'],
  AAPL: ['aapl', 'apple', '苹果'],
  MSFT: ['msft', 'microsoft', '微软'],
  TSLA: ['tsla', 'tesla', '特斯拉'],
  AMZN: ['amzn', 'amazon', '亚马逊'],
  GOOGL: ['googl', 'google', 'alphabet', '谷歌'],
  META: ['meta', 'facebook', '扎克伯格'],
  AMD: ['amd', '超威'],
  SPY: ['spy', 's&p 500', '标普', '美股大盘'],
  QQQ: ['qqq', 'nasdaq', '纳指', '纳斯达克'],
  BABA: ['baba', 'alibaba', '阿里巴巴', '阿里'],
  COIN: ['coinbase', 'coin'],
  PLTR: ['pltr', 'palantir'],
  BTCUSDT: ['btc', 'bitcoin', '比特币'],
  ETHUSDT: ['eth', 'ethereum', '以太坊'],
  SOLUSDT: ['sol', 'solana'],
  BNBUSDT: ['bnb', 'binance', '币安'],
  XRPUSDT: ['xrp', 'ripple', '瑞波'],
  DOGEUSDT: ['doge', 'dogecoin', '狗狗币'],
  ADAUSDT: ['ada', 'cardano'],
  AVAXUSDT: ['avax', 'avalanche'],
  LINKUSDT: ['chainlink', 'link'],
  SUIUSDT: ['sui'],
};

function getTargetAliases(target) {
  const upper = target.symbol.toUpperCase();
  if (SYMBOL_ALIASES[upper]) return SYMBOL_ALIASES[upper];
  if (target.market === 'crypto') {
    return [upper.replace(/USDT$/, '').toLowerCase()];
  }
  return [upper.toLowerCase()];
}

function matchesAliases(text, aliases) {
  const lower = text.toLowerCase();
  for (const alias of aliases) {
    if (!alias) continue;
    if (/^[a-z0-9]{1,4}$/.test(alias)) {
      const re = new RegExp(`(^|[^a-z0-9])${alias}([^a-z0-9]|$)`, 'i');
      if (re.test(lower)) return true;
    } else if (lower.includes(alias)) {
      return true;
    }
  }
  return false;
}

async function collectTargetNews(targets, finnhubKey, includeCnMacro, proxyCfg) {
  const collected = [];
  const usedSources = new Set();
  const key = (finnhubKey || '').trim();

  const usTargets = targets.filter((t) => t.market === 'us').slice(0, 8);
  const cryptoTargets = targets.filter((t) => t.market === 'crypto');

  const nowMs = Date.now();
  const toDate = new Date(nowMs).toISOString().slice(0, 10);
  const fromDate = new Date(nowMs - 5 * 86400000).toISOString().slice(0, 10);

  const tasks = [];

  if (key && usTargets.length > 0) {
    for (const t of usTargets) {
      tasks.push(
        (async () => {
          try {
            const url = `https://finnhub.io/api/v1/company-news?symbol=${encodeURIComponent(
              t.symbol
            )}&from=${fromDate}&to=${toDate}&token=${encodeURIComponent(key)}`;
            const text = await safeFetchText(
              url,
              { Accept: 'application/json' },
              { retries: 0, timeoutMs: 7000, proxyCfg }
            );
            const arr = JSON.parse(text);
            if (!Array.isArray(arr)) return;
            usedSources.add('Finnhub 美股快讯');
            for (const item of arr.slice(0, 20)) {
              if (!item.headline || !item.url) continue;
              collected.push({
                id: `fh_us_${t.symbol}_${item.id ?? item.url}`,
                symbol: t.symbol,
                market: 'us',
                title: item.headline.trim(),
                summary: (item.summary ?? '').trim(),
                source: item.source || 'Finnhub',
                url: item.url,
                publishedAt: Number(item.datetime) || Math.floor(nowMs / 1000),
                lang: 'en',
              });
            }
          } catch {
            // Isolate per-target errors
          }
        })()
      );
    }
  }

  if (key && cryptoTargets.length > 0) {
    tasks.push(
      (async () => {
        try {
          const url = `https://finnhub.io/api/v1/news?category=crypto&token=${encodeURIComponent(key)}`;
          const text = await safeFetchText(
            url,
            { Accept: 'application/json' },
            { retries: 0, timeoutMs: 7000, proxyCfg }
          );
          const arr = JSON.parse(text);
          if (!Array.isArray(arr)) return;
          usedSources.add('Finnhub 加密快讯');
          for (const item of arr.slice(0, 80)) {
            if (!item.headline || !item.url) continue;
            const hay = `${item.headline} ${item.summary ?? ''}`;
            for (const ct of cryptoTargets) {
              if (matchesAliases(hay, getTargetAliases(ct))) {
                collected.push({
                  id: `fh_cr_${ct.symbol}_${item.id ?? item.url}`,
                  symbol: ct.symbol,
                  market: 'crypto',
                  title: item.headline.trim(),
                  summary: (item.summary ?? '').trim(),
                  source: item.source || 'Crypto News',
                  url: item.url,
                  publishedAt: Number(item.datetime) || Math.floor(nowMs / 1000),
                  lang: 'en',
                });
                break;
              }
            }
          }
        } catch {
          // ignore
        }
      })()
    );
  }

  tasks.push(
    (async () => {
      try {
        const url = 'https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=2516&k=&num=50&page=1';
        const text = await safeFetchText(
          url,
          { Referer: 'https://finance.sina.com.cn/' },
          { retries: 0, timeoutMs: 7000, proxyCfg }
        );
        const json = JSON.parse(text);
        const list = json?.result?.data ?? [];
        if (!Array.isArray(list)) return;
        usedSources.add('新浪美股中文快讯');

        for (const row of list) {
          if (!row.title || !row.url) continue;
          const hay = `${row.title} ${row.intro ?? ''}`;
          let matched = null;
          for (const t of targets) {
            if (matchesAliases(hay, getTargetAliases(t))) {
              matched = t;
              break;
            }
          }
          if (matched) {
            collected.push({
              id: `sina_${matched.symbol}_${row.docid ?? row.url}`,
              symbol: matched.symbol,
              market: matched.market,
              title: row.title.trim(),
              summary: (row.intro ?? '').trim(),
              source: row.media_name || '新浪财经',
              url: row.url,
              publishedAt: Number(row.ctime) || Math.floor(nowMs / 1000),
              lang: 'zh',
            });
          } else if (includeCnMacro) {
            collected.push({
              id: `sina_macro_${row.docid ?? row.url}`,
              symbol: 'MARKET',
              market: 'us',
              title: row.title.trim(),
              summary: (row.intro ?? '').trim(),
              source: row.media_name || '新浪美股',
              url: row.url,
              publishedAt: Number(row.ctime) || Math.floor(nowMs / 1000),
              lang: 'zh',
            });
          }
        }
      } catch {
        // ignore
      }
    })()
  );

  await Promise.all(tasks);

  const seen = new Set();
  const deduped = [];
  for (const item of collected.sort((a, b) => b.publishedAt - a.publishedAt)) {
    const keyStr = `${item.url}|${item.title.toLowerCase().slice(0, 60)}`;
    if (seen.has(keyStr)) continue;
    seen.add(keyStr);
    deduped.push(item);
    if (deduped.length >= 100) break;
  }

  return {
    items: deduped,
    sources: Array.from(usedSources),
    fetchedAt: Math.floor(Date.now() / 1000),
  };
}

async function fetchBinanceViaServer(pathAndQuery, proxyCfg) {
  let lastErr;
  for (const base of BINANCE_REST_BASES) {
    try {
      return await safeFetchText(
        `${base}${pathAndQuery}`,
        { Accept: 'application/json' },
        { retries: 0, proxyCfg }
      );
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error('Binance REST 请求失败');
}

function splitCryptoPair(symbol) {
  const clean = String(symbol || '').trim().toUpperCase();
  const quotes = ['USDT', 'USDC', 'FDUSD', 'BUSD', 'BTC', 'ETH', 'USD'];
  for (const q of quotes) {
    if (clean.endsWith(q) && clean.length > q.length) {
      return { base: clean.slice(0, -q.length), quote: q };
    }
  }
  return { base: clean, quote: 'USDT' };
}

async function fetchBinanceKlinesNormalized(symbol, interval, limit, proxyCfg) {
  const text = await fetchBinanceViaServer(
    `/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(
      interval
    )}&limit=${encodeURIComponent(limit)}`,
    proxyCfg
  );
  const raw = JSON.parse(text || '[]');
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('Binance 返回空 K 线');
  return raw
    .map((item) => ({
      time: Math.floor(Number(item[0]) / 1000),
      open: parseFloat(String(item[1])),
      high: parseFloat(String(item[2])),
      low: parseFloat(String(item[3])),
      close: parseFloat(String(item[4])),
      volume: parseFloat(String(item[5])),
    }))
    .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close));
}

async function fetchOKXKlinesNormalized(symbol, interval, limit, proxyCfg) {
  const { base, quote } = splitCryptoPair(symbol);
  const instId = `${base}-${quote}`;
  const barMap = {
    '1m': '1m',
    '5m': '5m',
    '15m': '15m',
    '1h': '1H',
    '4h': '4H',
    '1d': '1Dutc',
    '1w': '1Wutc',
  };
  const bar = barMap[interval] || '15m';
  const clampedLimit = Math.min(300, Math.max(10, Number(limit) || 300));
  const text = await safeFetchText(
    `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(
      instId
    )}&bar=${encodeURIComponent(bar)}&limit=${clampedLimit}`,
    { Accept: 'application/json' },
    { retries: 0, proxyCfg, timeoutMs: 8000 }
  );
  const json = JSON.parse(text || '{}');
  if (json.code !== '0' || !Array.isArray(json.data) || json.data.length === 0) {
    throw new Error(json.msg || `OKX 未找到 ${instId}`);
  }
  return json.data
    .map((row) => ({
      time: Math.floor(Number(row[0]) / 1000),
      open: parseFloat(String(row[1])),
      high: parseFloat(String(row[2])),
      low: parseFloat(String(row[3])),
      close: parseFloat(String(row[4])),
      volume: parseFloat(String(row[5])),
    }))
    .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close))
    .sort((a, b) => a.time - b.time);
}

const KNOWN_US_STOCK_BASES = new Set([
  'NVDA', 'AAPL', 'MSFT', 'TSLA', 'AMZN', 'GOOGL', 'GOOG', 'META', 'AMD',
  'SPY', 'QQQ', 'TQQQ', 'BABA', 'COIN', 'MSTR', 'HOOD', 'PLTR', 'CRCL',
  'NFLX', 'AVGO', 'INTC', 'ORCL', 'ARM', 'MU', 'TSM', 'UBER', 'JPM',
]);

function isLikelyTokenizedStockSymbol(symbol) {
  const clean = String(symbol || '').trim().toUpperCase();
  if (!clean.endsWith('USDT')) return false;
  const base = clean.slice(0, -4);
  if (KNOWN_US_STOCK_BASES.has(base)) return true;
  if (/(X|ON|G)$/.test(base)) {
    const stem = base.replace(/(X|ON|G)$/, '');
    if (KNOWN_US_STOCK_BASES.has(stem)) return true;
  }
  return false;
}

function getGatePairCandidates(symbol) {
  const { base, quote } = splitCryptoPair(symbol);
  const candidates = [`${base}_${quote}`];
  // If user typed NVDAUSDT or MSFTUSDT, also try xStocks (NVDAX_USDT), Ondo (MSFTON_USDT), Gate (NVDAG_USDT)
  if (!/(X|ON|G)$/.test(base) && quote === 'USDT') {
    candidates.push(`${base}X_${quote}`, `${base}ON_${quote}`, `${base}G_${quote}`);
  }
  return candidates;
}

async function fetchGateKlinesNormalized(symbol, interval, limit, proxyCfg) {
  const tfMap = {
    '1m': '1m',
    '5m': '5m',
    '15m': '15m',
    '1h': '1h',
    '4h': '4h',
    '1d': '1d',
    '1w': '7d',
  };
  const tf = tfMap[interval] || '15m';
  const clampedLimit = Math.min(300, Math.max(10, Number(limit) || 300));
  const candidates = getGatePairCandidates(symbol);
  let lastErr = null;

  for (const pair of candidates) {
    try {
      const text = await safeFetchText(
        `https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=${encodeURIComponent(
          pair
        )}&interval=${encodeURIComponent(tf)}&limit=${clampedLimit}`,
        { Accept: 'application/json' },
        { retries: 0, proxyCfg, timeoutMs: 8000 }
      );
      const raw = JSON.parse(text || '[]');
      if (!Array.isArray(raw) || raw.length === 0) {
        throw new Error(`Gate.io 返回空 K 线 (${pair})`);
      }
      // Gate v4 candlesticks: [ts_sec, quote_vol, close, high, low, open, base_vol, window_closed]
      const candles = raw
        .map((row) => ({
          time: Number(row[0]),
          open: parseFloat(String(row[5])),
          high: parseFloat(String(row[3])),
          low: parseFloat(String(row[4])),
          close: parseFloat(String(row[2])),
          volume: parseFloat(String(row[6] ?? row[1] ?? 0)),
        }))
        .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close))
        .sort((a, b) => a.time - b.time);
      if (candles.length > 0) {
        return { candles, resolvedPair: pair };
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error(`Gate.io 未找到 ${symbol}`);
}

async function fetchBybitKlinesNormalized(symbol, interval, limit, proxyCfg) {
  const tfMap = {
    '1m': '1',
    '5m': '5',
    '15m': '15',
    '1h': '60',
    '4h': '240',
    '1d': 'D',
    '1w': 'W',
  };
  const tf = tfMap[interval] || '15';
  const clampedLimit = Math.min(300, Math.max(10, Number(limit) || 300));
  const text = await safeFetchText(
    `https://api.bybit.com/v5/market/kline?category=spot&symbol=${encodeURIComponent(
      symbol
    )}&interval=${encodeURIComponent(tf)}&limit=${clampedLimit}`,
    { Accept: 'application/json' },
    { retries: 0, proxyCfg, timeoutMs: 8000 }
  );
  const json = JSON.parse(text || '{}');
  const list = json?.result?.list;
  if (json.retCode !== 0 || !Array.isArray(list) || list.length === 0) {
    throw new Error(json.retMsg || `Bybit 未找到 ${symbol}`);
  }
  return list
    .map((row) => ({
      time: Math.floor(Number(row[0]) / 1000),
      open: parseFloat(String(row[1])),
      high: parseFloat(String(row[2])),
      low: parseFloat(String(row[3])),
      close: parseFloat(String(row[4])),
      volume: parseFloat(String(row[5])),
    }))
    .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close))
    .sort((a, b) => a.time - b.time);
}

async function fetchBinanceTickersNormalized(symbols, proxyCfg) {
  const candidates = symbols.filter((s) => !isLikelyTokenizedStockSymbol(s));
  if (candidates.length === 0) return {};

  const parseItem = (item) => ({
    symbol: item.symbol,
    price: parseFloat(item.lastPrice),
    change24h: parseFloat(item.priceChange),
    changePercent24h: parseFloat(item.priceChangePercent),
    high24h: parseFloat(item.highPrice),
    low24h: parseFloat(item.lowPrice),
    volume24h: parseFloat(item.volume),
    quoteVolume24h: parseFloat(item.quoteVolume),
  });

  const map = {};
  try {
    const encoded = encodeURIComponent(JSON.stringify(candidates));
    const text = await fetchBinanceViaServer(`/ticker/24hr?symbols=${encoded}`, proxyCfg);
    const list = JSON.parse(text || '[]');
    if (Array.isArray(list)) {
      for (const item of list) {
        if (item?.symbol) map[item.symbol] = parseItem(item);
      }
    }
  } catch {
    // If one unlisted symbol poisons Binance batch call, fall back to per-symbol fetches
    await Promise.allSettled(
      candidates.slice(0, 20).map(async (sym) => {
        const text = await fetchBinanceViaServer(
          `/ticker/24hr?symbol=${encodeURIComponent(sym)}`,
          proxyCfg
        );
        const item = JSON.parse(text || '{}');
        if (item?.symbol) map[item.symbol] = parseItem(item);
      })
    );
  }
  return map;
}

async function fetchOKXTickersNormalized(symbols, proxyCfg) {
  const wantedByInst = new Map();
  for (const sym of symbols) {
    const { base, quote } = splitCryptoPair(sym);
    wantedByInst.set(`${base}-${quote}`, sym);
  }
  const text = await safeFetchText(
    'https://www.okx.com/api/v5/market/tickers?instType=SPOT',
    { Accept: 'application/json' },
    { retries: 0, proxyCfg, timeoutMs: 8000 }
  );
  const json = JSON.parse(text || '{}');
  if (json.code !== '0' || !Array.isArray(json.data)) {
    throw new Error(json.msg || 'OKX 行情获取失败');
  }
  const map = {};
  for (const item of json.data) {
    const sym = wantedByInst.get(item.instId);
    if (!sym) continue;
    const price = parseFloat(item.last);
    const open24h = parseFloat(item.open24h);
    const change24h = Number.isFinite(open24h) ? price - open24h : 0;
    const changePercent24h = open24h > 0 ? (change24h / open24h) * 100 : 0;
    map[sym] = {
      symbol: sym,
      price,
      change24h,
      changePercent24h,
      high24h: parseFloat(item.high24h) || price,
      low24h: parseFloat(item.low24h) || price,
      volume24h: parseFloat(item.vol24h) || 0,
      quoteVolume24h: parseFloat(item.volCcy24h) || 0,
    };
  }
  if (Object.keys(map).length === 0) throw new Error('OKX 未匹配到所选交易对');
  return map;
}

async function fetchGateTickersNormalized(symbols, proxyCfg) {
  const map = {};
  const tasks = symbols.slice(0, 30).map(async (sym) => {
    const candidates = getGatePairCandidates(sym);
    for (const pair of candidates) {
      try {
        const text = await safeFetchText(
          `https://api.gateio.ws/api/v4/spot/tickers?currency_pair=${encodeURIComponent(pair)}`,
          { Accept: 'application/json' },
          { retries: 0, proxyCfg, timeoutMs: 8000 }
        );
        const arr = JSON.parse(text || '[]');
        const item = Array.isArray(arr) ? arr[0] : null;
        if (!item || !item.last) continue;
        const price = parseFloat(item.last);
        const pct = parseFloat(item.change_percentage) || 0;
        const openApprox = pct !== -100 ? price / (1 + pct / 100) : price;
        map[sym] = {
          symbol: sym,
          price,
          change24h: price - openApprox,
          changePercent24h: pct,
          high24h: parseFloat(item.high_24h) || price,
          low24h: parseFloat(item.low_24h) || price,
          volume24h: parseFloat(item.base_volume) || 0,
          quoteVolume24h: parseFloat(item.quote_volume) || 0,
        };
        break;
      } catch {
        // try next suffix candidate (e.g. X / ON / G)
      }
    }
  });
  await Promise.allSettled(tasks);
  if (Object.keys(map).length === 0) throw new Error('Gate.io 行情获取失败');
  return map;
}

async function fetchBybitTickersNormalized(symbols, proxyCfg) {
  const wanted = new Set(symbols);
  const text = await safeFetchText(
    'https://api.bybit.com/v5/market/tickers?category=spot',
    { Accept: 'application/json' },
    { retries: 0, proxyCfg, timeoutMs: 8000 }
  );
  const json = JSON.parse(text || '{}');
  const list = json?.result?.list;
  if (json.retCode !== 0 || !Array.isArray(list)) {
    throw new Error(json.retMsg || 'Bybit 行情获取失败');
  }
  const map = {};
  for (const item of list) {
    if (!wanted.has(item.symbol)) continue;
    const price = parseFloat(item.lastPrice);
    const prev = parseFloat(item.prevPrice24h);
    const pct = (parseFloat(item.price24hPcnt) || 0) * 100;
    map[item.symbol] = {
      symbol: item.symbol,
      price,
      change24h: Number.isFinite(prev) ? price - prev : 0,
      changePercent24h: pct,
      high24h: parseFloat(item.highPrice24h) || price,
      low24h: parseFloat(item.lowPrice24h) || price,
      volume24h: parseFloat(item.volume24h) || 0,
      quoteVolume24h: parseFloat(item.turnover24h) || 0,
    };
  }
  if (Object.keys(map).length === 0) throw new Error('Bybit 未匹配到所选交易对');
  return map;
}

function getCryptoProviderOrder(preferred, symbolHint = '') {
  const all = ['gate', 'okx', 'binance', 'bybit'];
  if (preferred && all.includes(preferred)) {
    return [preferred, ...all.filter((p) => p !== preferred)];
  }
  // Tokenized US stocks (*XUSDT / *ONUSDT / NVDAUSDT etc.) are primarily listed on Gate.io
  if (symbolHint && isLikelyTokenizedStockSymbol(symbolHint)) {
    return ['gate', 'bybit', 'okx', 'binance'];
  }
  return ['binance', 'gate', 'okx', 'bybit'];
}

async function safeFetchBuffer(url, headers = {}, options = {}) {
  const { timeoutMs = 9000, proxyCfg = null } = options;
  if (proxyCfg?.enabled && proxyCfg.url) {
    // Fallback to text buffer if proxy enabled
    const txt = await safeFetchText(url, headers, options);
    return Buffer.from(txt, 'utf8');
  }
  const res = await fetch(url, {
    headers: { 'User-Agent': BROWSER_UA, ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function normalizeAShareCode(raw) {
  const clean = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\.(SH|SZ|BJ|SS)$/i, (m) => {
      const sfx = m.slice(1).toUpperCase();
      return sfx === 'SS' ? '' : '';
    });
  if (/^(SH|SZ|BJ)\d{6}$/.test(clean)) return clean;
  const digits = clean.replace(/[^0-9]/g, '');
  if (digits.length === 6) {
    if (/^(6|5|9|000001$|000300$|000016$|000905$)/.test(digits)) {
      // Note: bare 000001 defaults to SZ000001 (Ping An Bank) unless prefixed SH000001
      if (/^(6|5|9)/.test(digits)) return `SH${digits}`;
    }
    if (/^(4|8|92)/.test(digits)) return `BJ${digits}`;
    return `SZ${digits}`;
  }
  return clean;
}

function cnWallClockToUnix(dateStr) {
  // Parses "YYYYMMDDHHMM" or "YYYY-MM-DD HH:MM:SS" or "YYYY-MM-DD" in Asia/Shanghai (fixed UTC+8)
  const s = String(dateStr || '').trim();
  let m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (m) {
    return Math.floor(
      Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0) / 1000
    ) - 8 * 3600;
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (m) {
    return Math.floor(
      Date.UTC(
        Number(m[1]),
        Number(m[2]) - 1,
        Number(m[3]),
        Number(m[4]),
        Number(m[5]),
        Number(m[6] || 0)
      ) / 1000
    ) - 8 * 3600;
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 1000);
  }
  return NaN;
}

function aggregateCandles4h(candles) {
  if (!Array.isArray(candles) || candles.length === 0) return [];
  const buckets = new Map();
  for (const c of candles) {
    // Group by 4-hour UTC+8 aligned block (2 bars per A-share 4h trading day)
    const shDay = Math.floor((c.time + 8 * 3600) / 86400);
    const key = shDay * 86400 - 8 * 3600 + 9 * 3600 + 30 * 60;
    const prev = buckets.get(key);
    if (!prev) {
      buckets.set(key, { ...c, time: key });
    } else {
      prev.high = Math.max(prev.high, c.high);
      prev.low = Math.min(prev.low, c.low);
      prev.close = c.close;
      prev.volume += c.volume;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

async function fetchTencentCNQuotes(symbols, proxyCfg) {
  const normalized = symbols.map(normalizeAShareCode).filter(Boolean);
  if (normalized.length === 0) return {};
  const query = normalized.map((s) => s.toLowerCase()).join(',');
  const url = `https://qt.gtimg.cn/q=${query}`;
  const buf = await safeFetchBuffer(url, { Referer: 'https://gu.qq.com/' }, { proxyCfg, timeoutMs: 8000 });
  const text = new TextDecoder('gbk').decode(buf);

  const tickers = {};
  for (const line of text.split(';')) {
    const m = line.match(/v_((?:sh|sz|bj)\d{6})="([^"]*)"/i);
    if (!m) continue;
    const sym = m[1].toUpperCase();
    const parts = m[2].split('~');
    if (parts.length < 36) continue;
    const price = parseFloat(parts[3]);
    const prevClose = parseFloat(parts[4]);
    if (!Number.isFinite(price) || price <= 0) continue;
    const change24h = Number.isFinite(parseFloat(parts[31]))
      ? parseFloat(parts[31])
      : Number.isFinite(prevClose)
      ? price - prevClose
      : 0;
    const changePercent24h = Number.isFinite(parseFloat(parts[32]))
      ? parseFloat(parts[32])
      : prevClose > 0
      ? (change24h / prevClose) * 100
      : 0;
    const high24h = parseFloat(parts[33]) || price;
    const low24h = parseFloat(parts[34]) || price;
    const volHands = parseFloat(parts[6]) || 0; // 手 (100 shares)
    const slashParts = String(parts[35] || '').split('/');
    const amountYuan = parseFloat(slashParts[2]) || (parseFloat(parts[37]) || 0) * 10000;
    tickers[sym] = {
      symbol: sym,
      price,
      change24h,
      changePercent24h,
      high24h,
      low24h,
      volume24h: volHands * 100,
      quoteVolume24h: amountYuan,
    };
  }
  return tickers;
}

async function fetchTencentCNKlines(symbol, tf, proxyCfg) {
  const sym = normalizeAShareCode(symbol);
  const code = sym.toLowerCase();

  if (tf === '1d' || tf === '1w') {
    const period = tf === '1w' ? 'week' : 'day';
    const url = `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${encodeURIComponent(
      code
    )},${period},,,300,qfq`;
    const text = await safeFetchText(
      url,
      { Referer: 'https://gu.qq.com/', Accept: 'application/json' },
      { retries: 0, proxyCfg, timeoutMs: 8000 }
    );
    const json = JSON.parse(text || '{}');
    const node = json?.data?.[code];
    const rows = node?.[`qfq${period}`] || node?.[period];
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new Error(`腾讯 A 股无 ${sym} ${period} 数据`);
    }
    return rows
      .map((r) => ({
        time: cnWallClockToUnix(r[0]),
        open: parseFloat(r[1]),
        close: parseFloat(r[2]),
        high: parseFloat(r[3]),
        low: parseFloat(r[4]),
        volume: (parseFloat(r[5]) || 0) * 100,
      }))
      .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close))
      .sort((a, b) => a.time - b.time);
  }

  const barMap = { '1m': 'm1', '5m': 'm5', '15m': 'm15', '1h': 'm60', '4h': 'm60' };
  const bar = barMap[tf] || 'm15';
  const count = tf === '4h' ? 320 : 260;
  const url = `https://ifzq.gtimg.cn/appstock/app/kline/mkline?param=${encodeURIComponent(
    code
  )},${bar},,${count}`;
  const text = await safeFetchText(
    url,
    { Referer: 'https://gu.qq.com/', Accept: 'application/json' },
    { retries: 0, proxyCfg, timeoutMs: 8000 }
  );
  const json = JSON.parse(text || '{}');
  const rows = json?.data?.[code]?.[bar];
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error(`腾讯 A 股无 ${sym} ${bar} 分时数据`);
  }
  const parsed = rows
    .map((r) => ({
      time: cnWallClockToUnix(r[0]),
      open: parseFloat(r[1]),
      close: parseFloat(r[2]),
      high: parseFloat(r[3]),
      low: parseFloat(r[4]),
      volume: (parseFloat(r[5]) || 0) * 100,
    }))
    .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close))
    .sort((a, b) => a.time - b.time);

  return tf === '4h' ? aggregateCandles4h(parsed) : parsed;
}

async function fetchSinaCNKlines(symbol, tf, proxyCfg) {
  const sym = normalizeAShareCode(symbol);
  const code = sym.toLowerCase();
  const scaleMap = {
    '1m': 5,
    '5m': 5,
    '15m': 15,
    '1h': 60,
    '4h': 60,
    '1d': 240,
    '1w': 1200,
  };
  const scale = scaleMap[tf] || 15;
  const url = `https://quotes.sina.cn/cn/api/jsonp_v2.php/cb/CN_MarketDataService.getKLineData?symbol=${encodeURIComponent(
    code
  )}&scale=${scale}&ma=no&datalen=260`;
  const text = await safeFetchText(
    url,
    { Referer: 'https://finance.sina.com.cn/' },
    { retries: 0, proxyCfg, timeoutMs: 8000 }
  );
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start === -1 || end <= start) throw new Error(`新浪 A 股无 ${sym} K 线数据`);
  const raw = JSON.parse(text.slice(start, end + 1));
  if (!Array.isArray(raw) || raw.length === 0) throw new Error(`新浪 A 股空 K 线 (${sym})`);

  const parsed = raw
    .map((r) => ({
      time: cnWallClockToUnix(r.day),
      open: parseFloat(r.open),
      high: parseFloat(r.high),
      low: parseFloat(r.low),
      close: parseFloat(r.close),
      volume: parseFloat(r.volume) || 0,
    }))
    .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close))
    .sort((a, b) => a.time - b.time);

  return tf === '4h' ? aggregateCandles4h(parsed) : parsed;
}

async function searchSinaCNStocks(query, proxyCfg) {
  const q = String(query || '').trim();
  if (!q) return [];
  const url = `https://suggest3.sinajs.cn/suggest/type=11,12,81&key=${encodeURIComponent(q)}`;
  const buf = await safeFetchBuffer(
    url,
    { Referer: 'https://finance.sina.com.cn/' },
    { proxyCfg, timeoutMs: 6000 }
  );
  const text = new TextDecoder('gbk').decode(buf);
  const m = text.match(/"([^"]*)"/);
  if (!m || !m[1]) return [];
  const results = [];
  const seen = new Set();
  for (const row of m[1].split(';')) {
    const cols = row.split(',');
    if (cols.length < 5) continue;
    const rawCode = String(cols[3] || '').toUpperCase();
    if (!/^(SH|SZ|BJ)\d{6}$/.test(rawCode)) continue;
    if (seen.has(rawCode)) continue;
    seen.add(rawCode);
    const digits = rawCode.slice(2);
    const name = String(cols[4] || cols[0] || digits).trim();
    const exchange = rawCode.startsWith('SH')
      ? '上交所'
      : rawCode.startsWith('BJ')
      ? '北交所'
      : '深交所';
    results.push({
      symbol: rawCode,
      market: 'cn',
      displayCode: digits,
      quoteAsset: 'CNY',
      name,
      exchange,
      pricePrecision: 2,
    });
    if (results.length >= 12) break;
  }
  return results;
}

export async function fetchMarketCandlesForVault(market, symbol, timeframe, vault) {
  const userProxy = getUserProxyConfig(vault || {});
  const sym = String(symbol || '').trim().toUpperCase();
  const tf = String(timeframe || '15m').trim();

  if (market === 'cn') {
    const errors = [];
    for (const p of ['tencent', 'sina']) {
      try {
        const candles =
          p === 'tencent'
            ? await fetchTencentCNKlines(sym, tf, userProxy)
            : await fetchSinaCNKlines(sym, tf, userProxy);
        return { candles, provider: p };
      } catch (err) {
        errors.push(`${p}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    throw new Error(`A 股 K 线获取失败（${errors.join(' | ')}）`);
  }

  if (market === 'crypto') {
    const preferred = String(vault?.preferences?.cryptoProvider || 'auto').trim().toLowerCase();
    const order = getCryptoProviderOrder(preferred, sym);
    const errors = [];
    for (const p of order) {
      try {
        if (p === 'gate') {
          const g = await fetchGateKlinesNormalized(sym, tf, 150, userProxy);
          return { candles: g.candles, provider: p, resolvedPair: g.resolvedPair };
        }
        let candles;
        if (p === 'okx') candles = await fetchOKXKlinesNormalized(sym, tf, 150, userProxy);
        else if (p === 'bybit') candles = await fetchBybitKlinesNormalized(sym, tf, 150, userProxy);
        else candles = await fetchBinanceKlinesNormalized(sym, tf, 150, userProxy);
        return { candles, provider: p };
      } catch (err) {
        errors.push(`${p}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    throw new Error(`加密货币 K 线获取失败（${errors.join(' | ')}）`);
  }

  const preferredUs = String(vault?.preferences?.usProvider || 'sina').trim().toLowerCase();
  const providers =
    preferredUs === 'yahoo' ? ['yahoo', 'sina', 'tencent'] : ['sina', 'tencent', 'yahoo'];
  const errors = [];
  for (const p of providers) {
    try {
      let candles;
      if (p === 'sina') candles = await fetchSinaUSKlines(sym, tf, userProxy);
      else if (p === 'tencent') {
        if (tf !== '1d' && tf !== '1w') continue;
        candles = await fetchTencentDailyOrWeeklyKlines(sym, tf, userProxy);
      } else {
        candles = await fetchYahooUSKlines(sym, tf, userProxy);
      }
      return { candles, provider: p };
    } catch (err) {
      errors.push(`${p}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new Error(`美股 K 线获取失败（${errors.join(' | ')}）`);
}

export async function dispatchWebhookForVault(vault, signal, options = {}) {
  const userProxy = getUserProxyConfig(vault || {});
  const webhookUrl = String(options.webhookUrl || vault?.secrets?.webhookUrl || '').trim();
  const formatPref = String(options.format || vault?.preferences?.webhookFormat || 'auto').trim();
  const explicitChannel = String(
    options.channel !== undefined ? options.channel : vault?.preferences?.webhookChannel || ''
  ).trim();

  if (!webhookUrl) {
    throw new Error('请先在「设置 → 信号推送」中保存 Webhook URL');
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(webhookUrl);
    if (!/^https?:$/i.test(parsedUrl.protocol)) {
      throw new Error('仅支持 http:// 或 https:// 地址');
    }
  } catch (err) {
    throw new Error(`Webhook URL 格式无效：${err instanceof Error ? err.message : '请检查地址'}`);
  }

  const detectFormat = (urlStr, pref) => {
    if (pref && pref !== 'auto') return pref;
    const lower = urlStr.toLowerCase();
    if (lower.includes('sctapi.ftqq.com') || lower.includes('.ft07.com') || /\.send(\?|$)/i.test(lower)) return 'serverchan';
    if (lower.includes('open.feishu.cn') || lower.includes('open.larksuite.com')) return 'feishu';
    if (lower.includes('oapi.dingtalk.com')) return 'dingtalk';
    if (lower.includes('qyapi.weixin.qq.com')) return 'wecom';
    if (lower.includes('discord.com/api/webhooks') || lower.includes('discordapp.com/api/webhooks')) return 'discord';
    if (lower.includes('api.telegram.org')) return 'telegram';
    if (lower.includes('api.day.app')) return 'bark';
    return 'generic';
  };

  const resolvedFormat = detectFormat(webhookUrl, formatPref);
  const sentLabel =
    signal.sentiment === 'bullish'
      ? '🟢 利好'
      : signal.sentiment === 'bearish'
      ? '🔴 利空'
      : '🔵 中性/事件';
  const typeLabel =
    signal.type === 'price_alert'
      ? '价格预警'
      : signal.type === 'jev_news'
      ? 'Jev 突发信号'
      : signal.tier === 'Quant'
      ? '7×24 策略信号'
      : 'AI 信号';
  const scoreText =
    typeof signal.impactScore === 'number' ? `影响 ${signal.impactScore}/10` : '';
  const headerTitle = `[OpenTape ${typeLabel}] ${signal.symbol || 'MARKET'} · ${sentLabel}${
    scoreText ? ` · ${scoreText}` : ''
  }`;
  const detailLines = [
    signal.title ? `标题：${signal.title}` : '',
    signal.summary ? `摘要：${signal.summary}` : '',
    signal.reason ? `逻辑：${signal.reason}` : '',
    signal.model ? `模型：${signal.tier ? `${signal.tier} · ` : ''}${signal.model}` : '',
    signal.source ? `来源：${signal.source}` : '',
    signal.url ? `链接：${signal.url}` : '',
  ].filter(Boolean);
  const plainBody = detailLines.join('\n');

  let targetUrl = webhookUrl;
  let payload;
  let formBody = null;

  if (resolvedFormat === 'serverchan') {
    const channelVal = explicitChannel || parsedUrl.searchParams.get('channel') || '';
    targetUrl = `${parsedUrl.origin}${parsedUrl.pathname}`;
    const mdDesp = detailLines
      .map((l) => {
        if (l.startsWith('链接：')) {
          const u = l.slice(3).trim();
          return `[查看原文 / 打开终端](${u})`;
        }
        const colon = l.indexOf('：');
        return colon > 0 ? `**${l.slice(0, colon + 1)}**${l.slice(colon + 1)}` : l;
      })
      .join('\n\n');
    const form = new URLSearchParams();
    form.set('title', headerTitle.slice(0, 64));
    form.set('desp', mdDesp || headerTitle);
    if (channelVal) form.set('channel', channelVal);
    formBody = form.toString();
  } else if (resolvedFormat === 'feishu') {
    const template =
      signal.sentiment === 'bullish' ? 'green' : signal.sentiment === 'bearish' ? 'red' : 'blue';
    payload = {
      msg_type: 'interactive',
      card: {
        header: { template, title: { tag: 'plain_text', content: headerTitle } },
        elements: [
          {
            tag: 'markdown',
            content: detailLines
              .filter((l) => !l.startsWith('链接：'))
              .map((l) => `- **${l.slice(0, l.indexOf('：') + 1)}**${l.slice(l.indexOf('：') + 1)}`)
              .join('\n'),
          },
          ...(signal.url
            ? [
                {
                  tag: 'action',
                  actions: [
                    {
                      tag: 'button',
                      text: { tag: 'plain_text', content: '查看原文 / 打开终端' },
                      type: 'primary',
                      url: signal.url,
                    },
                  ],
                },
              ]
            : []),
        ],
      },
    };
  } else if (resolvedFormat === 'dingtalk') {
    payload = {
      msgtype: 'markdown',
      markdown: {
        title: headerTitle,
        text: `### ${headerTitle}\n\n${detailLines.map((l) => `- ${l}`).join('\n')}`,
      },
    };
  } else if (resolvedFormat === 'wecom') {
    const colorTag =
      signal.sentiment === 'bullish' ? 'info' : signal.sentiment === 'bearish' ? 'warning' : 'comment';
    payload = {
      msgtype: 'markdown',
      markdown: {
        content: `**<font color="${colorTag}">${headerTitle}</font>**\n${detailLines
          .map((l) => `> ${l}`)
          .join('\n')}`,
      },
    };
  } else if (resolvedFormat === 'discord') {
    const embedColor =
      signal.sentiment === 'bullish' ? 0x26a69a : signal.sentiment === 'bearish' ? 0xef5350 : 0x2962ff;
    payload = {
      username: 'OpenTape Signal Bot',
      embeds: [
        {
          title: headerTitle,
          description: [signal.title, signal.summary, signal.reason].filter(Boolean).join('\n\n'),
          url: signal.url || undefined,
          color: embedColor,
          fields: [
            ...(signal.symbol ? [{ name: '标的', value: String(signal.symbol), inline: true }] : []),
            ...(scoreText ? [{ name: '评分', value: scoreText, inline: true }] : []),
            ...(signal.model ? [{ name: '引擎', value: `${signal.tier ? `${signal.tier} · ` : ''}${signal.model}`, inline: true }] : []),
          ],
          timestamp: new Date().toISOString(),
        },
      ],
    };
  } else if (resolvedFormat === 'telegram') {
    const chatId = parsedUrl.searchParams.get('chat_id') || '';
    targetUrl = `${parsedUrl.origin}${parsedUrl.pathname}`;
    payload = {
      ...(chatId ? { chat_id: chatId } : {}),
      text: `${headerTitle}\n\n${plainBody}`,
      disable_web_page_preview: false,
    };
  } else if (resolvedFormat === 'bark') {
    payload = {
      title: headerTitle,
      body: plainBody,
      group: 'OpenTape',
      ...(signal.url ? { url: signal.url } : {}),
    };
  } else {
    payload = {
      event: options.isTest ? 'webhook.test' : 'signal.triggered',
      app: 'OpenTape',
      timestamp: new Date().toISOString(),
      title: headerTitle,
      text: plainBody,
      signal,
    };
  }

  const t0 = Date.now();
  const upstream =
    formBody !== null
      ? await safePostBody(
          targetUrl,
          formBody,
          'application/x-www-form-urlencoded',
          {},
          { proxyCfg: userProxy, timeoutMs: 12000 }
        )
      : await safePostJson(targetUrl, payload, {}, { proxyCfg: userProxy, timeoutMs: 12000 });
  const ms = Date.now() - t0;

  let respJson = null;
  try {
    respJson = JSON.parse(upstream.text || '{}');
  } catch {
    // non-JSON ok
  }

  const logicalErr =
    (respJson && typeof respJson.code === 'number' && respJson.code !== 0 && respJson.code !== 200
      ? respJson.msg || respJson.message || `code ${respJson.code}`
      : null) ||
    (respJson && respJson.data && typeof respJson.data.errno === 'number' && respJson.data.errno !== 0
      ? respJson.data.error || `errno ${respJson.data.errno}`
      : null) ||
    (respJson && typeof respJson.errcode === 'number' && respJson.errcode !== 0
      ? respJson.errmsg || `errcode ${respJson.errcode}`
      : null) ||
    (respJson && respJson.ok === false
      ? respJson.description || 'Webhook rejected'
      : null);

  if (upstream.status < 200 || upstream.status >= 300 || logicalErr) {
    const err = new Error(
      `Webhook 推送失败 (${resolvedFormat} / HTTP ${upstream.status}): ${
        logicalErr || upstream.text.slice(0, 220)
      }`
    );
    err.httpStatus = upstream.status >= 400 ? upstream.status : 502;
    throw err;
  }

  return { ok: true, format: resolvedFormat, ms };
}

function normalizeApiBase(rawBase) {
  let base = String(rawBase || '').trim().replace(/\/+$/, '');
  if (!base) return '';
  return base;
}

function buildApiEndpoint(rawBase, suffix) {
  const base = normalizeApiBase(rawBase);
  if (!base) return '';
  // If user pasted a full endpoint path directly, strip known leaf paths first
  const stripped = base.replace(
    /\/(chat\/completions|responses|messages|models(?:\/[^/?#]+)?(?::[a-zA-Z]+)?)$/i,
    ''
  );
  if (/\/v\d+(beta)?(\/openai)?$/i.test(stripped)) {
    return `${stripped}${suffix}`;
  }
  return `${stripped}/v1${suffix}`;
}

export function isAntigravityMode(baseUrl, protocol) {
  return (
    protocol === 'antigravity' ||
    (protocol === 'auto' && /\/antigravity(\/|$)/i.test(String(baseUrl || '')))
  );
}

export function resolveAntigravityRoot(rawBase) {
  let base = normalizeApiBase(rawBase);
  if (!base) return '';
  base = base.replace(
    /\/(chat\/completions|responses|messages|models(?:\/[^/?#]+)?(?::[a-zA-Z]+)?)$/i,
    ''
  );
  const agMatch = base.match(/^(.*\/antigravity)(?:\/v\d+(?:beta)?(?:\/openai)?)?$/i);
  if (agMatch) {
    return agMatch[1];
  }
  const root = base.replace(/\/v\d+(?:beta)?(?:\/openai)?$/i, '');
  return `${root}/antigravity`;
}

function resolveGeminiV1BetaBase(rawBase) {
  let base = normalizeApiBase(rawBase);
  if (!base) return '';
  base = base.replace(/\/models(?:\/[^/?#]+)?(?::[a-zA-Z]+)?$/i, '');
  if (/\/v\d+(?:beta)?$/i.test(base)) {
    return base;
  }
  return `${base}/v1beta`;
}

function extractGeminiCandidateParts(parsed) {
  let content = '';
  let reasoning = '';
  let model = '';
  const items = Array.isArray(parsed) ? parsed : [parsed];
  for (const node of items) {
    if (node?.modelVersion) model = node.modelVersion;
    else if (node?.model) model = node.model;
    const candidates = Array.isArray(node?.candidates) ? node.candidates : [];
    for (const cand of candidates) {
      const parts = Array.isArray(cand?.content?.parts) ? cand.content.parts : [];
      for (const part of parts) {
        if (typeof part?.text !== 'string' || !part.text) continue;
        if (part.thought === true) reasoning += part.text;
        else content += part.text;
      }
    }
  }
  return { content, reasoning, model };
}

function extractResponsesOutput(parsed) {
  let content = '';
  let reasoning = '';
  if (typeof parsed?.output_text === 'string' && parsed.output_text) {
    content = parsed.output_text;
  }
  if (Array.isArray(parsed?.output)) {
    const textParts = [];
    const reasonParts = [];
    for (const item of parsed.output) {
      if (item?.type === 'reasoning' && Array.isArray(item.summary)) {
        for (const s of item.summary) {
          if (typeof s?.text === 'string') reasonParts.push(s.text);
        }
      }
      if (Array.isArray(item?.content)) {
        for (const part of item.content) {
          if (
            (part?.type === 'output_text' || part?.type === 'text') &&
            typeof part?.text === 'string'
          ) {
            textParts.push(part.text);
          }
        }
      }
    }
    if (!content && textParts.length > 0) content = textParts.join('\n');
    if (reasonParts.length > 0) reasoning = reasonParts.join('\n');
  }
  return { content, reasoning };
}

function parseSseResponsesText(rawText) {
  let content = '';
  let reasoning = '';
  let model = '';
  for (const line of String(rawText || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const dataStr = trimmed.slice(5).trim();
    if (!dataStr || dataStr === '[DONE]') continue;
    try {
      const evt = JSON.parse(dataStr);
      if (evt?.response?.model) model = evt.response.model;
      if (evt?.modelVersion) model = evt.modelVersion;
      if (evt?.model) model = evt.model;
      // OpenAI Responses streaming delta
      if (evt?.type === 'response.output_text.delta' && typeof evt.delta === 'string') {
        content += evt.delta;
      } else if (
        evt?.type === 'response.reasoning_summary_text.delta' &&
        typeof evt.delta === 'string'
      ) {
        reasoning += evt.delta;
      } else if (evt?.type === 'response.completed' && evt?.response) {
        const extracted = extractResponsesOutput(evt.response);
        if (extracted.content) content = extracted.content;
        if (extracted.reasoning) reasoning = extracted.reasoning;
      } else if (evt?.choices?.[0]?.delta?.content) {
        // OpenAI Chat Completions streaming fallback
        content += evt.choices[0].delta.content;
      } else if (evt?.choices?.[0]?.delta?.reasoning_content) {
        reasoning += evt.choices[0].delta.reasoning_content;
      } else if (evt?.type === 'content_block_delta') {
        // Anthropic SSE streaming fallback
        if (evt?.delta?.type === 'text_delta' && typeof evt.delta.text === 'string') {
          content += evt.delta.text;
        } else if (evt?.delta?.type === 'thinking_delta' && typeof evt.delta.thinking === 'string') {
          reasoning += evt.delta.thinking;
        }
      } else if (Array.isArray(evt?.candidates)) {
        // Gemini native SSE streaming fallback
        const g = extractGeminiCandidateParts(evt);
        if (g.content) content += g.content;
        if (g.reasoning) reasoning += g.reasoning;
      }
    } catch {
      // ignore non-JSON SSE lines
    }
  }
  return { content, reasoning, model };
}

function extractUpstreamErrorMessage(upstream) {
  let parsedResp = {};
  try {
    parsedResp = JSON.parse(upstream.text);
  } catch {
    // raw text
  }
  const errNode = Array.isArray(parsedResp) ? parsedResp[0] : parsedResp;
  return (
    errNode?.error?.message ??
    (typeof errNode?.message === 'string' ? errNode.message : undefined) ??
    (typeof errNode?.detail === 'string' ? errNode.detail : undefined) ??
    upstream.text.slice(0, 320) ??
    `HTTP ${upstream.status}`
  );
}

async function executeResponsesApiCall(
  baseUrl,
  apiKey,
  model,
  messages,
  userProxy,
  timeoutMs = 90000
) {
  const endpoint = baseUrl.endsWith('/responses')
    ? baseUrl
    : buildApiEndpoint(baseUrl, '/responses');
  const headers = {
    Accept: 'text/event-stream, application/json',
  };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

  const systemParts = [];
  const inputItems = [];
  for (const m of messages) {
    if (m.role === 'system') {
      systemParts.push(String(m.content || ''));
    } else {
      const isAssistant = m.role === 'assistant';
      inputItems.push({
        type: 'message',
        role: isAssistant ? 'assistant' : 'user',
        content: [
          {
            type: isAssistant ? 'output_text' : 'input_text',
            text: String(m.content || ''),
          },
        ],
      });
    }
  }

  // Exact OpenAI Codex wire_api="responses" payload (required by sub2api Codex & official Responses API)
  const payload = {
    model,
    instructions:
      systemParts.join('\n\n').trim() ||
      'You are a helpful institutional financial analysis assistant.',
    input: inputItems,
    store: false,
    stream: true,
  };

  let upstream = await safePostJson(endpoint, payload, headers, {
    proxyCfg: userProxy,
    timeoutMs,
  });

  // Fallback to non-streaming JSON if a gateway rejects stream:true
  if (upstream.status === 400 && /stream/i.test(upstream.text || '')) {
    upstream = await safePostJson(
      endpoint,
      { ...payload, stream: false },
      { ...headers, Accept: 'application/json' },
      { proxyCfg: userProxy, timeoutMs }
    );
  }

  if (upstream.status < 200 || upstream.status >= 300) {
    return { ok: false, status: upstream.status, error: extractUpstreamErrorMessage(upstream) };
  }

  const trimmed = upstream.text.trimStart();
  if (trimmed.startsWith('data:') || trimmed.startsWith('event:') || upstream.text.includes('\ndata:')) {
    const sse = parseSseResponsesText(upstream.text);
    return { ok: true, content: sse.content, reasoning: sse.reasoning, model: sse.model || model };
  }

  const parsed = JSON.parse(upstream.text || '{}');
  const extracted = extractResponsesOutput(parsed);
  return {
    ok: true,
    content: extracted.content,
    reasoning: extracted.reasoning,
    model: parsed.model ?? model,
  };
}

async function executeAnthropicCall(
  baseUrl,
  apiKey,
  model,
  messages,
  temperature,
  userProxy,
  timeoutMs = 90000
) {
  const endpoint = baseUrl.endsWith('/messages')
    ? baseUrl
    : buildApiEndpoint(baseUrl, '/messages');
  const headers = {
    'anthropic-version': '2023-06-01',
  };
  if (apiKey) {
    headers['x-api-key'] = apiKey;
    headers['Authorization'] = `Bearer ${apiKey}`;
  }

  const systemParts = [];
  const anthMsgs = [];
  for (const m of messages) {
    if (m.role === 'system') {
      systemParts.push(String(m.content || ''));
    } else {
      anthMsgs.push({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: String(m.content || ''),
      });
    }
  }

  const payload = {
    model,
    max_tokens: 4096,
    messages: anthMsgs,
    ...(systemParts.length > 0 ? { system: systemParts.join('\n\n') } : {}),
    ...(typeof temperature === 'number' ? { temperature } : {}),
  };

  let upstream = await safePostJson(endpoint, payload, headers, {
    proxyCfg: userProxy,
    timeoutMs,
  });

  if (
    upstream.status === 400 &&
    typeof temperature === 'number' &&
    /temperature/i.test(upstream.text || '')
  ) {
    const { temperature: _t, ...withoutTemp } = payload;
    upstream = await safePostJson(endpoint, withoutTemp, headers, {
      proxyCfg: userProxy,
      timeoutMs,
    });
  }

  if (upstream.status < 200 || upstream.status >= 300) {
    return { ok: false, status: upstream.status, error: extractUpstreamErrorMessage(upstream) };
  }

  if (upstream.text.trimStart().startsWith('event:') || upstream.text.includes('\ndata:')) {
    const sse = parseSseResponsesText(upstream.text);
    return { ok: true, content: sse.content, reasoning: sse.reasoning, model: sse.model || model };
  }

  const parsed = JSON.parse(upstream.text || '{}');
  const blocks = Array.isArray(parsed?.content) ? parsed.content : [];
  const textParts = blocks
    .filter((b) => b?.type === 'text' && typeof b?.text === 'string')
    .map((b) => b.text);
  const thinkParts = blocks
    .filter((b) => b?.type === 'thinking' && typeof b?.thinking === 'string')
    .map((b) => b.thinking);

  return {
    ok: true,
    content: textParts.join('\n'),
    reasoning: thinkParts.join('\n'),
    model: parsed.model ?? model,
  };
}

async function executeGeminiNativeCall(
  v1betaBaseUrl,
  apiKey,
  model,
  messages,
  temperature,
  userProxy,
  timeoutMs = 90000
) {
  const base = resolveGeminiV1BetaBase(v1betaBaseUrl);
  const cleanModel = String(model || '').replace(/^models\//, '').trim();
  const endpoint = `${base}/models/${encodeURIComponent(cleanModel)}:generateContent`;

  const headers = {
    Accept: 'application/json, text/event-stream',
  };
  if (apiKey) {
    headers['x-goog-api-key'] = apiKey;
    headers['Authorization'] = `Bearer ${apiKey}`;
  }

  const systemParts = [];
  const contents = [];
  for (const m of messages) {
    const text = String(m.content || '');
    if (m.role === 'system') {
      if (text.trim()) systemParts.push(text);
      continue;
    }
    const role = m.role === 'assistant' ? 'model' : 'user';
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) {
      prev.parts.push({ text });
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  }
  if (contents.length === 0) {
    contents.push({ role: 'user', parts: [{ text: 'Hello' }] });
  }

  const payload = {
    contents,
    ...(systemParts.length > 0
      ? { systemInstruction: { parts: [{ text: systemParts.join('\n\n').trim() }] } }
      : {}),
    ...(typeof temperature === 'number' ? { generationConfig: { temperature } } : {}),
  };

  let upstream = await safePostJson(endpoint, payload, headers, {
    proxyCfg: userProxy,
    timeoutMs,
  });

  if (
    upstream.status === 400 &&
    typeof temperature === 'number' &&
    /temperature/i.test(upstream.text || '')
  ) {
    const { generationConfig: _g, ...withoutTemp } = payload;
    upstream = await safePostJson(endpoint, withoutTemp, headers, {
      proxyCfg: userProxy,
      timeoutMs,
    });
  }

  // Some gateways require streaming on Gemini Antigravity endpoints
  if (
    (upstream.status === 400 || upstream.status === 404 || upstream.status === 405) &&
    /stream/i.test(upstream.text || '')
  ) {
    const streamEndpoint = `${base}/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`;
    upstream = await safePostJson(
      streamEndpoint,
      payload,
      { ...headers, Accept: 'text/event-stream, application/json' },
      { proxyCfg: userProxy, timeoutMs }
    );
  }

  if (upstream.status < 200 || upstream.status >= 300) {
    return {
      ok: false,
      status: upstream.status,
      error: extractUpstreamErrorMessage(upstream),
      rawText: upstream.text,
    };
  }

  const trimmed = upstream.text.trimStart();
  if (trimmed.startsWith('data:') || trimmed.startsWith('event:') || upstream.text.includes('\ndata:')) {
    const sse = parseSseResponsesText(upstream.text);
    return { ok: true, content: sse.content, reasoning: sse.reasoning, model: sse.model || cleanModel };
  }

  const parsed = JSON.parse(upstream.text || '{}');
  const extracted = extractGeminiCandidateParts(parsed);
  return {
    ok: true,
    content: extracted.content,
    reasoning: extracted.reasoning,
    model: extracted.model || cleanModel,
  };
}

async function executeOpenAIChatCall(
  baseUrl,
  apiKey,
  model,
  messages,
  temperature,
  userProxy,
  timeoutMs = 90000
) {
  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : buildApiEndpoint(baseUrl, '/chat/completions');

  const headers = {};
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

  const basePayload = { model, messages };
  const payloadWithTemp =
    typeof temperature === 'number' ? { ...basePayload, temperature } : basePayload;

  let upstream = await safePostJson(endpoint, payloadWithTemp, headers, {
    proxyCfg: userProxy,
    timeoutMs,
  });

  if (
    upstream.status === 400 &&
    typeof temperature === 'number' &&
    /temperature/i.test(upstream.text || '')
  ) {
    upstream = await safePostJson(endpoint, basePayload, headers, {
      proxyCfg: userProxy,
      timeoutMs,
    });
  }

  if (upstream.status < 200 || upstream.status >= 300) {
    return {
      ok: false,
      status: upstream.status,
      error: extractUpstreamErrorMessage(upstream),
      rawText: upstream.text,
    };
  }

  if (upstream.text.trimStart().startsWith('data:') || upstream.text.includes('\ndata:')) {
    const sse = parseSseResponsesText(upstream.text);
    return { ok: true, content: sse.content, reasoning: sse.reasoning, model: sse.model || model };
  }

  const parsed = JSON.parse(upstream.text || '{}');
  return {
    ok: true,
    content: parsed?.choices?.[0]?.message?.content ?? '',
    reasoning: parsed?.choices?.[0]?.message?.reasoning_content ?? '',
    model: parsed.model ?? model,
  };
}

export async function executeAICompletion({
  baseUrl,
  apiKey,
  model,
  protocol = 'auto',
  messages,
  temperature = 0.3,
  userProxy = { enabled: false, url: '' },
  timeoutMs = 90000,
}) {
  const normBase = normalizeApiBase(baseUrl);
  const proto = String(protocol || 'auto').trim();

  if (isAntigravityMode(normBase, proto)) {
    const agRoot = resolveAntigravityRoot(normBase);
    if (/^claude/i.test(model) || normBase.endsWith('/messages')) {
      let result = await executeAnthropicCall(
        `${agRoot}/v1/messages`,
        apiKey,
        model,
        messages,
        temperature,
        userProxy,
        timeoutMs
      );
      if (!result.ok && proto === 'auto' && (result.status === 404 || result.status === 405)) {
        const fb = await executeOpenAIChatCall(
          `${agRoot}/v1/chat/completions`,
          apiKey,
          model,
          messages,
          temperature,
          userProxy,
          timeoutMs
        );
        if (fb.ok) result = fb;
      }
      return result;
    }

    let result = await executeGeminiNativeCall(
      `${agRoot}/v1beta`,
      apiKey,
      model,
      messages,
      temperature,
      userProxy,
      timeoutMs
    );
    if (!result.ok && (result.status === 404 || result.status === 405) && !/^gemini/i.test(model)) {
      const anthFb = await executeAnthropicCall(
        `${agRoot}/v1/messages`,
        apiKey,
        model,
        messages,
        temperature,
        userProxy,
        timeoutMs
      );
      if (anthFb.ok) return anthFb;
      const chatFb = await executeOpenAIChatCall(
        `${agRoot}/v1/chat/completions`,
        apiKey,
        model,
        messages,
        temperature,
        userProxy,
        timeoutMs
      );
      if (chatFb.ok) return chatFb;
    }
    return result;
  }

  if (
    proto === 'anthropic' ||
    (proto === 'auto' && (/^claude/i.test(model) || normBase.endsWith('/messages')))
  ) {
    let result = await executeAnthropicCall(
      normBase,
      apiKey,
      model,
      messages,
      temperature,
      userProxy,
      timeoutMs
    );
    if (!result.ok && proto === 'auto' && (result.status === 404 || result.status === 405)) {
      result = await executeOpenAIChatCall(
        normBase,
        apiKey,
        model,
        messages,
        temperature,
        userProxy,
        timeoutMs
      );
    }
    return result;
  }

  if (proto === 'auto' && /\/v1beta(\/|$)/i.test(normBase) && !/\/openai(\/|$)/i.test(normBase)) {
    return executeGeminiNativeCall(
      normBase,
      apiKey,
      model,
      messages,
      temperature,
      userProxy,
      timeoutMs
    );
  }

  if (
    proto === 'openai-responses' ||
    (proto === 'auto' && (normBase.endsWith('/responses') || /sub2api/i.test(normBase)))
  ) {
    let result = await executeResponsesApiCall(
      normBase,
      apiKey,
      model,
      messages,
      userProxy,
      timeoutMs
    );
    if (!result.ok && proto === 'auto' && (result.status === 404 || result.status === 405)) {
      const fallback = await executeOpenAIChatCall(
        normBase,
        apiKey,
        model,
        messages,
        temperature,
        userProxy,
        timeoutMs
      );
      if (fallback.ok) result = fallback;
    }
    return result;
  }

  if (proto === 'openai-chat') {
    return executeOpenAIChatCall(
      normBase,
      apiKey,
      model,
      messages,
      temperature,
      userProxy,
      timeoutMs
    );
  }

  // auto: try /v1/chat/completions first, auto-fallback to /v1/responses on 404/405/503 or explicit hint
  let result = await executeOpenAIChatCall(
    normBase,
    apiKey,
    model,
    messages,
    temperature,
    userProxy,
    timeoutMs
  );
  if (
    !result.ok &&
    (result.status === 404 ||
      result.status === 405 ||
      result.status === 503 ||
      /\/responses|not supported in chat\/completions|use the responses api/i.test(
        result.error || result.rawText || ''
      ))
  ) {
    const fallback = await executeResponsesApiCall(
      normBase,
      apiKey,
      model,
      messages,
      userProxy,
      timeoutMs
    );
    if (fallback.ok) result = fallback;
  }
  return result;
}

export async function callAIForVault(vault, moduleId, messages, temperature = 0.2) {
  const mod = vault?.preferences?.aiModules?.[moduleId];
  const provider = String(mod?.provider || vault?.preferences?.aiProvider || 'openai').trim();
  const channel = getProviderChannelFromVault(vault, provider);
  const baseUrl = normalizeApiBase(channel.baseUrl || vault?.preferences?.aiBaseUrl || '');
  const protocol = String(channel.protocol || vault?.preferences?.aiProtocol || 'auto').trim();
  const apiKey = getProviderApiKeyFromVault(vault, provider);
  const fallbackModel =
    moduleId === 'translator'
      ? vault?.preferences?.aiModelTranslator || vault?.preferences?.aiModelFast
      : vault?.preferences?.aiModelFast || vault?.preferences?.aiModelStandard;
  const model = String(mod?.model || fallbackModel || '').trim();
  const userProxy = getUserProxyConfig(vault || {});

  if (!baseUrl || !model) {
    throw new Error('AI 模块未配置');
  }

  const res = await executeAICompletion({
    baseUrl,
    apiKey,
    model,
    protocol,
    messages,
    temperature,
    userProxy,
    timeoutMs: 45000,
  });

  if (!res.ok) {
    throw new Error(`AI HTTP ${res.status}: ${res.error}`);
  }
  return { content: res.content, model: res.model, provider };
}

export async function collectNewsForVault(vault) {
  const cfg = vault?.newsConfig;
  const targets = Array.isArray(cfg?.targets) ? cfg.targets : [];
  if (targets.length === 0) {
    return { items: [], sources: [], fetchedAt: Math.floor(Date.now() / 1000) };
  }
  const userProxy = getUserProxyConfig(vault || {});
  const finnhubKey = String(vault?.secrets?.finnhubKey || '').trim();
  const includeCnMacro = Boolean(cfg?.includeCnMacro);
  return collectTargetNews(targets, finnhubKey, includeCnMacro, userProxy);
}

export async function screenNewsWithJevForVault(vault, article) {
  const apiKey = String(vault?.secrets?.jevApiKey || '').trim();
  const endpoint = String(
    vault?.preferences?.jevEndpoint || 'https://api.typesafe.ai/v1/systemone'
  ).trim();
  const model = String(vault?.preferences?.jevModel || 'jev-latest').trim();
  if (!apiKey || !endpoint) throw new Error('Jev 未配置');

  const userProxy = getUserProxyConfig(vault || {});
  const state = {
    symbol: article.symbol,
    market: article.market,
    source: article.source,
    headline: article.title,
    summary: (article.summary || '').slice(0, 320),
  };
  const questions = {
    sentiment: { type: 'enum', values: ['bullish', 'bearish', 'neutral'] },
    isHighImpact: { type: 'boolean', description: 'Material price-moving catalyst (>=7/10)?' },
    isBreaking: { type: 'boolean', description: 'Breaking new event rather than opinion/recap?' },
  };
  const up = await safePostJson(
    endpoint,
    { model, state, questions },
    { Authorization: `Bearer ${apiKey}` },
    { proxyCfg: userProxy, timeoutMs: 12000 }
  );
  if (up.status < 200 || up.status >= 300) {
    throw new Error(`Jev HTTP ${up.status}`);
  }
  const parsed = JSON.parse(up.text || '{}');
  const ans = parsed.answers || parsed.results || parsed;
  const sentRaw = String(ans?.sentiment?.value ?? ans?.sentiment ?? 'neutral').toLowerCase();
  const sentiment = sentRaw === 'bullish' || sentRaw === 'bearish' ? sentRaw : 'neutral';
  const highProb = Number(ans?.isHighImpact?.probability ?? (ans?.isHighImpact?.value ? 0.8 : 0.3));
  const breakProb = Number(ans?.isBreaking?.probability ?? (ans?.isBreaking?.value ? 0.8 : 0.3));
  const impactScore10 = Math.max(1, Math.min(10, Math.round(highProb * 10)));
  return {
    sentiment,
    sentimentConfidence: Number(ans?.sentiment?.probability ?? 0.7),
    impactScore10,
    breakingProb: breakProb,
  };
}

let cryptoScannerCache = { ts: 0, provider: '', items: [] };
let fearGreedCache = { ts: 0, data: null };

function classifyCryptoDerivativeItem(raw) {
  const fundingRate = Number(raw.fundingRate) || 0;
  const fundingPct = fundingRate * 100; // per 8h in %
  const fundingAnnualizedPct = fundingPct * 3 * 365;
  const change24hPct = Number(raw.change24hPct) || 0;
  const openInterestUsd = Number(raw.openInterestUsd) || 0;
  const volume24hUsd = Number(raw.volume24hUsd) || 0;
  const oiToVol = volume24hUsd > 0 ? openInterestUsd / volume24hUsd : 0;
  const markPrice = Number(raw.markPrice) || Number(raw.lastPrice) || 0;
  const indexPrice = Number(raw.indexPrice) || 0;
  const basisPct = indexPrice > 0 && markPrice > 0 ? ((markPrice - indexPrice) / indexPrice) * 100 : 0;

  let tag = 'neutral';
  let tagLabel = '常态观望';
  let rationale = '资金费率与涨跌幅处于常态区间';
  let score = 40;

  if (fundingPct <= -0.015 && change24hPct >= -2.5) {
    tag = 'short_squeeze';
    tagLabel = '🔥 逼空预警';
    score = Math.min(98, Math.round(70 + Math.abs(fundingPct) * 400 + Math.max(0, change24hPct) * 2));
    rationale = `空头费率 ${fundingPct.toFixed(4)}%/8h（年化 ${fundingAnnualizedPct.toFixed(
      0
    )}%${basisPct < -0.05 ? ` · 贴水 ${basisPct.toFixed(2)}%` : ''}），价格拒绝下跌，空头拥挤易触发轧空`;
  } else if (change24hPct >= 4.0 && fundingPct < 0.035 && volume24hUsd >= 40_000_000) {
    tag = 'momentum_breakout';
    tagLabel = '⚡ 资金突破';
    score = Math.min(95, Math.round(65 + Math.min(20, change24hPct * 1.8) + Math.min(10, oiToVol * 10)));
    rationale = `24h 放量上涨 +${change24hPct.toFixed(2)}% 且费率温和（${fundingPct.toFixed(
      4
    )}%），未出现多头过热`;
  } else if (fundingPct >= 0.04) {
    tag = 'crowded_long';
    tagLabel = '⚠️ 多头过热';
    score = Math.min(92, Math.round(65 + fundingPct * 350));
    rationale = `正费率偏高 ${fundingPct.toFixed(4)}%/8h（年化 +${fundingAnnualizedPct.toFixed(
      0
    )}%），杠杆多头拥挤，警惕回调/插针杀多`;
  } else if (change24hPct <= -6.0 && fundingPct <= 0.005) {
    tag = 'oversold_flush';
    tagLabel = '🧊 超跌极值';
    score = Math.min(90, Math.round(62 + Math.min(25, Math.abs(change24hPct) * 2)));
    rationale = `24h 急跌 ${change24hPct.toFixed(2)}% 且费率转凉，关注右侧放量止跌反弹机会`;
  } else {
    score = Math.min(60, Math.round(35 + Math.min(15, Math.abs(change24hPct) * 2) + Math.min(10, oiToVol * 8)));
  }

  return {
    symbol: raw.symbol,
    markPrice,
    indexPrice,
    basisPct,
    lastPrice: Number(raw.lastPrice) || markPrice,
    change24hPct,
    fundingRate,
    fundingPct,
    fundingAnnualizedPct,
    nextFundingTime: Number(raw.nextFundingTime) || 0,
    openInterestUsd,
    volume24hUsd,
    oiToVol,
    tag,
    tagLabel,
    alphaScore: score,
    rationale,
  };
}

async function fetchCryptoScannerFromBybit(proxyCfg) {
  const text = await safeFetchText(
    'https://api.bybit.com/v5/market/tickers?category=linear',
    { Accept: 'application/json' },
    { retries: 0, proxyCfg, timeoutMs: 9000 }
  );
  const json = JSON.parse(text || '{}');
  const list = json?.result?.list;
  if (json.retCode !== 0 || !Array.isArray(list)) {
    throw new Error(json.retMsg || 'Bybit Linear 拉取失败');
  }
  return list
    .filter((item) => typeof item?.symbol === 'string' && item.symbol.endsWith('USDT'))
    .map((item) =>
      classifyCryptoDerivativeItem({
        symbol: item.symbol,
        lastPrice: parseFloat(item.lastPrice),
        markPrice: parseFloat(item.markPrice || item.lastPrice),
        indexPrice: parseFloat(item.indexPrice) || 0,
        change24hPct: (parseFloat(item.price24hPcnt) || 0) * 100,
        fundingRate: parseFloat(item.fundingRate) || 0,
        nextFundingTime: Number(item.nextFundingTime) || 0,
        openInterestUsd: parseFloat(item.openInterestValue) || 0,
        volume24hUsd: parseFloat(item.turnover24h) || 0,
      })
    );
}

async function fetchCryptoScannerFromGate(proxyCfg) {
  const text = await safeFetchText(
    'https://api.gateio.ws/api/v4/futures/usdt/tickers',
    { Accept: 'application/json' },
    { retries: 0, proxyCfg, timeoutMs: 9000 }
  );
  const list = JSON.parse(text || '[]');
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('Gate.io Futures 拉取失败');
  }
  return list
    .filter((item) => typeof item?.contract === 'string' && item.contract.endsWith('_USDT'))
    .map((item) => {
      const symbol = item.contract.replace('_USDT', 'USDT');
      const last = parseFloat(item.last) || 0;
      const mark = parseFloat(item.mark_price) || last;
      const totalSize = parseFloat(item.total_size) || 0;
      const mult = parseFloat(item.quanto_multiplier) || 1;
      const oiUsd = totalSize * mult * mark;
      return classifyCryptoDerivativeItem({
        symbol,
        lastPrice: last,
        markPrice: mark,
        indexPrice: parseFloat(item.index_price) || 0,
        change24hPct: parseFloat(item.change_percentage) || 0,
        fundingRate: parseFloat(item.funding_rate) || 0,
        nextFundingTime: 0,
        openInterestUsd: oiUsd,
        volume24hUsd: parseFloat(item.volume_24h_quote || item.volume_24h_settle) || 0,
      });
    });
}

export async function scanCryptoDerivativesMarket(proxyCfg, { forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && cryptoScannerCache.items.length > 0 && now - cryptoScannerCache.ts < 20000) {
    return {
      provider: cryptoScannerCache.provider,
      scannedAt: Math.floor(cryptoScannerCache.ts / 1000),
      items: cryptoScannerCache.items,
    };
  }

  const errors = [];
  for (const source of [
    { id: 'bybit', fn: () => fetchCryptoScannerFromBybit(proxyCfg) },
    { id: 'gate', fn: () => fetchCryptoScannerFromGate(proxyCfg) },
  ]) {
    try {
      const all = await source.fn();
      const liquid = all.filter((x) => x.volume24hUsd >= 15_000_000 && x.markPrice > 0);
      liquid.sort((a, b) => {
        if (b.alphaScore !== a.alphaScore) return b.alphaScore - a.alphaScore;
        return b.volume24hUsd - a.volume24hUsd;
      });
      cryptoScannerCache = { ts: now, provider: source.id, items: liquid };
      return {
        provider: source.id,
        scannedAt: Math.floor(now / 1000),
        items: liquid,
      };
    } catch (err) {
      errors.push(`${source.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new Error(`加密衍生品雷达拉取失败（${errors.join(' | ')}）`);
}

export async function fetchCryptoDerivativesForVault(symbol, vault) {
  const clean = String(symbol || '').trim().toUpperCase();
  if (!clean) return null;
  const userProxy = getUserProxyConfig(vault || {});
  try {
    const scan = await scanCryptoDerivativesMarket(userProxy);
    const match = scan.items.find((x) => x.symbol === clean);
    if (match) return { ...match, provider: scan.provider };
  } catch {
    // fall through to direct OKX single-pair fetch
  }

  try {
    const { base, quote } = splitCryptoPair(clean);
    const instId = `${base}-${quote}-SWAP`;
    const [frTxt, oiTxt, tkTxt] = await Promise.all([
      safeFetchText(
        `https://www.okx.com/api/v5/public/funding-rate?instId=${encodeURIComponent(instId)}`,
        { Accept: 'application/json' },
        { retries: 0, proxyCfg: userProxy, timeoutMs: 7000 }
      ),
      safeFetchText(
        `https://www.okx.com/api/v5/public/open-interest?instId=${encodeURIComponent(instId)}`,
        { Accept: 'application/json' },
        { retries: 0, proxyCfg: userProxy, timeoutMs: 7000 }
      ),
      safeFetchText(
        `https://www.okx.com/api/v5/market/ticker?instId=${encodeURIComponent(instId)}`,
        { Accept: 'application/json' },
        { retries: 0, proxyCfg: userProxy, timeoutMs: 7000 }
      ),
    ]);
    const fr = JSON.parse(frTxt || '{}')?.data?.[0];
    const oi = JSON.parse(oiTxt || '{}')?.data?.[0];
    const tk = JSON.parse(tkTxt || '{}')?.data?.[0];
    if (!tk) return null;
    const last = parseFloat(tk.last) || 0;
    const open24h = parseFloat(tk.open24h) || last;
    const change24hPct = open24h > 0 ? ((last - open24h) / open24h) * 100 : 0;
    const oiUsd = (parseFloat(oi?.oiCcy) || 0) * last;
    return {
      ...classifyCryptoDerivativeItem({
        symbol: clean,
        lastPrice: last,
        markPrice: last,
        change24hPct,
        fundingRate: parseFloat(fr?.fundingRate) || 0,
        nextFundingTime: Number(fr?.nextFundingTime) || 0,
        openInterestUsd: oiUsd,
        volume24hUsd: parseFloat(tk.volCcy24h) * last || 0,
      }),
      provider: 'okx',
    };
  } catch {
    return null;
  }
}

export async function fetchCryptoMacroOverview(proxyCfg) {
  let fearGreed = null;
  const now = Date.now();
  if (fearGreedCache.data && now - fearGreedCache.ts < 600_000) {
    fearGreed = fearGreedCache.data;
  } else {
    try {
      const txt = await safeFetchText(
        'https://api.alternative.me/fng/?limit=2',
        { Accept: 'application/json' },
        { retries: 0, proxyCfg, timeoutMs: 6000 }
      );
      const json = JSON.parse(txt || '{}');
      const cur = json?.data?.[0];
      const prev = json?.data?.[1];
      if (cur) {
        const val = Number(cur.value);
        const zhMap = {
          'Extreme Fear': '极度恐慌',
          Fear: '恐慌',
          Neutral: '中性',
          Greed: '贪婪',
          'Extreme Greed': '极度贪婪',
        };
        fearGreed = {
          value: val,
          classification: cur.value_classification || '',
          zhLabel: zhMap[cur.value_classification] || cur.value_classification || '',
          prevValue: prev ? Number(prev.value) : val,
        };
        fearGreedCache = { ts: now, data: fearGreed };
      }
    } catch {
      // optional macro indicator
    }
  }

  let regime = {
    btcChange24h: 0,
    altMedianChange24h: 0,
    btcOiSharePct: 0,
    avgFundingPct: 0,
    label: '常态震荡',
    hint: '等待方向选择',
  };

  try {
    const scan = await scanCryptoDerivativesMarket(proxyCfg);
    const items = scan.items || [];
    const btc = items.find((x) => x.symbol === 'BTCUSDT');
    const alts = items.filter((x) => x.symbol !== 'BTCUSDT' && x.symbol !== 'ETHUSDT').slice(0, 20);
    const btcChg = btc?.change24hPct ?? 0;
    const altSorted = alts.map((a) => a.change24hPct).sort((a, b) => a - b);
    const altMed = altSorted.length > 0 ? altSorted[Math.floor(altSorted.length / 2)] : 0;
    const totalOi = items.reduce((s, x) => s + (x.openInterestUsd || 0), 0);
    const btcOiSharePct = totalOi > 0 && btc ? (btc.openInterestUsd / totalOi) * 100 : 0;
    const avgFundingPct =
      items.length > 0
        ? items.reduce((s, x) => s + (x.fundingPct || 0), 0) / items.length
        : 0;

    let label = '均衡震荡';
    let hint = 'BTC 与主流山寨节奏相近，按个币结构交易';
    if (btcChg - altMed >= 2.0) {
      label = 'BTC 吸血期';
      hint = '资金集中大饼，山寨偏弱，优先做 BTC 或减少山寨多单';
    } else if (altMed - btcChg >= 2.0 && altMed > 0) {
      label = '山寨强势期';
      hint = '风险偏好扩散，强势山寨突破赔率更高';
    } else if (btcChg >= 2.5 && altMed >= 2.5) {
      label = '全市场共振上涨';
      hint = '多头趋势顺畅，顺势持有并开启移动止盈';
    } else if (btcChg <= -2.5 && altMed <= -2.5) {
      label = '全市场共振回撤';
      hint = '系统性去杠杆阶段，严控多单仓位或等待超跌极值';
    }

    regime = {
      btcChange24h: btcChg,
      altMedianChange24h: altMed,
      btcOiSharePct,
      avgFundingPct,
      label,
      hint,
    };
  } catch {
    // ignore if scanner unavailable
  }

  return {
    fearGreed,
    regime,
    updatedAt: Math.floor(now / 1000),
  };
}

async function exchangeHttpRequest(url, { method = 'GET', headers = {}, body, timeoutMs = 12000 }, proxyCfg) {
  if (proxyCfg?.enabled && proxyCfg.url?.trim()) {
    return fetchThroughHttpProxy(url, proxyCfg.url.trim(), headers, timeoutMs, method, body);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers: { 'User-Agent': BROWSER_UA, ...headers },
      body,
      signal: controller.signal,
    });
    return { status: res.status, text: await res.text() };
  } finally {
    clearTimeout(timer);
  }
}

export async function executeExchangeSignalForVault(vault, task, evalRes) {
  const apiKey = String(vault?.secrets?.exchangeApiKey || '').trim();
  const apiSecret = String(vault?.secrets?.exchangeApiSecret || '').trim();
  const passphrase = String(vault?.secrets?.exchangePassphrase || '').trim();
  if (!apiKey || !apiSecret) {
    throw new Error('未配置交易所 API Key / Secret');
  }
  if (task.market !== 'crypto') {
    return { actionSummary: '实盘自动下单仅支持加密货币永续合约' };
  }

  const exchangeId = String(vault?.preferences?.exchangeId || 'binance').trim().toLowerCase();
  const testnet = vault?.preferences?.exchangeTestnet !== false;
  const envTag = testnet ? '测试网' : '实盘';
  const maxOrderUsd = Math.max(5, Number(vault?.preferences?.exchangeMaxOrderUsd) || 100);
  const reqUsd = Math.max(5, Number(task.exchangeNotionalUsd) || 50);
  const leverage = Math.max(1, Math.min(20, Math.round(Number(task.exchangeLeverage) || 3)));
  const marginMode = task.exchangeMarginMode === 'cross' ? 'cross' : 'isolated';
  const userProxy = getUserProxyConfig(vault || {});
  const httpFn = (url, opts) => exchangeHttpRequest(url, opts, userProxy);

  const symClean = String(task.symbol || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const price = Number(evalRes.closePrice) || 0;
  if (price <= 0) throw new Error('无效信号参考价');

  // 1. Check live exchange positions first to prevent duplicate entries & enable clean close
  const snap = await fetchExchangeAccountSnapshot(
    { exchangeId, apiKey, apiSecret, passphrase, testnet },
    httpFn
  );
  const openPos = (snap.positions || []).find(
    (p) => String(p.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '') === symClean && p.qty > 0
  );

  // Compute strategy SL/TP prices (ATR dynamic or fixed %)
  const cfg = task.strategy || {};
  const atr = Number(evalRes.atr) || 0;
  const computeSlTp = (side) => {
    let stopLoss = 0;
    let takeProfit = 0;
    if (cfg.useAtrStops && atr > 0) {
      const slMult = Math.max(0.2, Number(cfg.atrSlMult) || 2);
      const tpMult = Math.max(0, Number(cfg.atrTpMult) || 4);
      stopLoss = side === 'long' ? Math.max(0, price - atr * slMult) : price + atr * slMult;
      if (tpMult > 0) {
        takeProfit = side === 'long' ? price + atr * tpMult : Math.max(0, price - atr * tpMult);
      }
    } else {
      const slPct = Math.max(0, Number(cfg.stopLossPct) || 0);
      const tpPct = Math.max(0, Number(cfg.takeProfitPct) || 0);
      if (slPct > 0) stopLoss = side === 'long' ? price * (1 - slPct / 100) : price * (1 + slPct / 100);
      if (tpPct > 0) takeProfit = side === 'long' ? price * (1 + tpPct / 100) : price * (1 - tpPct / 100);
    }
    return { stopLoss, takeProfit };
  };

  if (evalRes.signal === 'buy') {
    if (openPos && openPos.side === 'short') {
      const cls = await closeExchangePosition(
        { exchangeId, apiKey, apiSecret, passphrase, testnet, symbol: symClean, side: 'short', qty: openPos.qty },
        httpFn
      );
      return { actionSummary: `${exchangeId.toUpperCase()}[${envTag}]平空 ${cls.symbol} (单号 ${cls.orderId})` };
    }
    if (openPos && openPos.side === 'long') {
      return { actionSummary: `${exchangeId.toUpperCase()}[${envTag}]已有同向多单，跳过重复开仓` };
    }
    const guard = evaluatePortfolioRiskGuard(vault.preferences?.paperAccount, vault.preferences?.portfolioRisk);
    if (!guard.allowed) {
      return { actionSummary: `${exchangeId.toUpperCase()}[${envTag}]风控拦截开多: ${guard.reason}` };
    }
    const notionalUsd = Math.min(maxOrderUsd, Math.max(5, Number((reqUsd * guard.sizeMultiplier).toFixed(2))));
    const { stopLoss, takeProfit } = computeSlTp('long');
    const ord = await placeCappedExchangeOrder(
      {
        exchangeId,
        apiKey,
        apiSecret,
        passphrase,
        testnet,
        symbol: symClean,
        side: 'long',
        notionalUsd,
        maxOrderUsd,
        referencePrice: price,
        orderType: 'market',
        leverage,
        marginMode,
        stopLoss,
        takeProfit,
      },
      httpFn
    );
    return {
      actionSummary: `${exchangeId.toUpperCase()}[${envTag}]开多 ${ord.symbol} ${leverage}x $${notionalUsd} (单号 ${ord.orderId}${ord.warning ? ` · ${ord.warning}` : ''})`,
    };
  }

  if (evalRes.signal === 'sell') {
    if (openPos && openPos.side === 'long') {
      const cls = await closeExchangePosition(
        { exchangeId, apiKey, apiSecret, passphrase, testnet, symbol: symClean, side: 'long', qty: openPos.qty },
        httpFn
      );
      return { actionSummary: `${exchangeId.toUpperCase()}[${envTag}]平多 ${cls.symbol} (单号 ${cls.orderId})` };
    }
    if (openPos && openPos.side === 'short') {
      return { actionSummary: `${exchangeId.toUpperCase()}[${envTag}]已有同向空单，跳过重复开仓` };
    }
    if (!cfg.allowShort || evalRes.blockShortOpen) {
      return { actionSummary: '' };
    }
    const guard = evaluatePortfolioRiskGuard(vault.preferences?.paperAccount, vault.preferences?.portfolioRisk);
    if (!guard.allowed) {
      return { actionSummary: `${exchangeId.toUpperCase()}[${envTag}]风控拦截开空: ${guard.reason}` };
    }
    const notionalUsd = Math.min(maxOrderUsd, Math.max(5, Number((reqUsd * guard.sizeMultiplier).toFixed(2))));
    const { stopLoss, takeProfit } = computeSlTp('short');
    const ord = await placeCappedExchangeOrder(
      {
        exchangeId,
        apiKey,
        apiSecret,
        passphrase,
        testnet,
        symbol: symClean,
        side: 'short',
        notionalUsd,
        maxOrderUsd,
        referencePrice: price,
        orderType: 'market',
        leverage,
        marginMode,
        stopLoss,
        takeProfit,
      },
      httpFn
    );
    return {
      actionSummary: `${exchangeId.toUpperCase()}[${envTag}]开空 ${ord.symbol} ${leverage}x $${notionalUsd} (单号 ${ord.orderId}${ord.warning ? ` · ${ord.warning}` : ''})`,
    };
  }

  return { actionSummary: '' };
}

export function ensureStrategyDaemonStarted() {
  startStrategyDaemon({
    fetchCandles: fetchMarketCandlesForVault,
    dispatchWebhook: dispatchWebhookForVault,
    callAI: callAIForVault,
    collectNews: collectNewsForVault,
    screenJev: screenNewsWithJevForVault,
    fetchCryptoDerivatives: fetchCryptoDerivativesForVault,
    scanCryptoMarket: (vault) => scanCryptoDerivativesMarket(getUserProxyConfig(vault || {})),
    executeExchangeSignal: executeExchangeSignalForVault,
  });
}

/**
 * Shared Node HTTP request handler for all `/api/*` endpoints.
 * Enforces Google account login and strictly isolates secrets & proxy settings per Google user.
 */
export async function handleApiRequest(req, res) {
  if (!req.url?.startsWith('/api/')) {
    return false;
  }

  const sendJson = (status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(body));
  };

  try {
    const parsed = new URL(req.url, 'http://127.0.0.1');

    // Public Docker health check
    if (parsed.pathname === '/api/health') {
      sendJson(200, { ok: true, uptime: Math.round(process.uptime()) });
      return true;
    }

    // Public auth status check (never leaks secrets or user vault before login)
    if (parsed.pathname === '/api/auth/status' && req.method === 'GET') {
      const user = getAuthenticatedUser(req);
      sendJson(200, {
        authEnforced: isAuthEnforced(),
        googleConfigured: isGoogleConfigured(),
        authenticated: Boolean(user),
        user: user
          ? { email: user.email, name: user.name, picture: user.picture }
          : null,
        callbackUrl: `${resolvePublicOrigin(req)}/api/auth/google/callback`,
      });
      return true;
    }

    // Google OAuth 2.0 initiation
    if (parsed.pathname === '/api/auth/google/start' && req.method === 'GET') {
      if (!isGoogleConfigured()) {
        res.statusCode = 302;
        res.setHeader(
          'Location',
          `/?auth_error=${encodeURIComponent('服务端尚未配置 GOOGLE_CLIENT_ID 与 GOOGLE_CLIENT_SECRET')}`
        );
        res.end();
        return true;
      }

      const { clientId } = getGoogleConfig();
      const redirectUri = `${resolvePublicOrigin(req)}/api/auth/google/callback`;
      const state = createOAuthStateCookie(req, res);

      const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      authUrl.searchParams.set('client_id', clientId);
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('scope', 'openid email profile');
      authUrl.searchParams.set('state', state);
      authUrl.searchParams.set('prompt', 'select_account');

      res.statusCode = 302;
      res.setHeader('Location', authUrl.toString());
      res.end();
      return true;
    }

    // Google OAuth 2.0 callback
    if (parsed.pathname === '/api/auth/google/callback' && req.method === 'GET') {
      const redirectWithError = (msg) => {
        res.statusCode = 302;
        res.setHeader('Location', `/?auth_error=${encodeURIComponent(msg)}`);
        res.end();
      };

      if (!isGoogleConfigured()) {
        redirectWithError('服务端尚未配置 Google OAuth 环境变量');
        return true;
      }

      const oauthErr = parsed.searchParams.get('error');
      if (oauthErr) {
        redirectWithError(`Google 登录已取消或失败 (${oauthErr})`);
        return true;
      }

      const code = parsed.searchParams.get('code') || '';
      const state = parsed.searchParams.get('state') || '';
      if (!verifyAndClearOAuthState(req, res, state)) {
        redirectWithError('Google 登录状态校验失败（请重试）');
        return true;
      }
      if (!code) {
        redirectWithError('缺少 Google 授权码');
        return true;
      }

      try {
        const { clientId, clientSecret } = getGoogleConfig();
        const redirectUri = `${resolvePublicOrigin(req)}/api/auth/google/callback`;
        const oauthProxy = getServerOAuthProxy();

        const form = new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        });

        const tokenRes = await safePostBody(
          'https://oauth2.googleapis.com/token',
          form.toString(),
          'application/x-www-form-urlencoded',
          {},
          { proxyCfg: oauthProxy, timeoutMs: 15000 }
        );
        const tokenJson = JSON.parse(tokenRes.text || '{}');
        if (tokenRes.status < 200 || tokenRes.status >= 300 || !tokenJson.access_token) {
          redirectWithError(
            `Google Token 交换失败：${tokenJson.error_description || tokenJson.error || tokenRes.status}`
          );
          return true;
        }

        const profileText = await safeFetchText(
          'https://openidconnect.googleapis.com/v1/userinfo',
          {
            Authorization: `Bearer ${tokenJson.access_token}`,
            Accept: 'application/json',
          },
          { retries: 0, timeoutMs: 12000, proxyCfg: oauthProxy }
        );
        const profile = JSON.parse(profileText || '{}');
        const sub = String(profile.sub || '').trim();
        const email = String(profile.email || '').trim().toLowerCase();

        if (!sub || !email || profile.email_verified === false) {
          redirectWithError('该 Google 账号邮箱未通过验证');
          return true;
        }

        if (!isGoogleEmailAllowed(email)) {
          redirectWithError(`账号 ${email} 不在服务端允许的邮箱白名单（GOOGLE_ALLOWED_EMAILS）中`);
          return true;
        }

        setSessionCookie(req, res, {
          sub,
          email,
          name: profile.name || email,
          picture: profile.picture || '',
        });
        res.statusCode = 302;
        res.setHeader('Location', '/');
        res.end();
        return true;
      } catch (err) {
        redirectWithError(
          `Google 登录网络异常：${err instanceof Error ? err.message : String(err)}`
        );
        return true;
      }
    }

    // Logout
    if (parsed.pathname === '/api/auth/logout' && req.method === 'POST') {
      clearSessionCookie(req, res);
      sendJson(200, { ok: true });
      return true;
    }

    // ---- Mandatory Google Account Auth Gate for ALL remaining /api/* endpoints ----
    const user = getAuthenticatedUser(req);
    if (!user) {
      sendJson(401, { error: '请先登录 Google 账号后访问' });
      return true;
    }

    // Load THIS authenticated user's isolated encrypted vault
    const vault = loadUserVault(user);
    const userProxy = getUserProxyConfig(vault);

    // Per-account encrypted vault read / update / secret deletion
    if (parsed.pathname === '/api/user/vault') {
      if (req.method === 'GET') {
        sendJson(200, toPublicVault(vault));
        return true;
      }
      if (req.method === 'PUT') {
        const rawBody = await readRequestBody(req);
        const body = JSON.parse(rawBody || '{}');
        const updated = updateUserVault(user, body);
        sendJson(200, toPublicVault(updated));
        return true;
      }
    }

    if (parsed.pathname === '/api/user/secret' && req.method === 'DELETE') {
      const field = parsed.searchParams.get('field') || '';
      if (!isAllowedSecretField(field)) {
        sendJson(400, { error: 'Invalid secret field' });
        return true;
      }
      const updated = updateUserVault(user, { secrets: { [field]: '' } });
      sendJson(200, toPublicVault(updated));
      return true;
    }

    // Per-account proxy connectivity test (uses submitted URL or user's saved encrypted proxyUrl)
    if (parsed.pathname === '/api/proxy/test' && req.method === 'POST') {
      const rawBody = await readRequestBody(req);
      const body = JSON.parse(rawBody || '{}');
      const submittedUrl = typeof body.url === 'string' ? body.url.trim() : '';
      const testProxy = {
        enabled: Boolean(body.enabled),
        url: submittedUrl || vault.secrets.proxyUrl || '',
      };

      const probe = async (url, headers = {}) => {
        const t0 = Date.now();
        try {
          await safeFetchText(url, headers, {
            retries: 0,
            proxyCfg: testProxy,
            timeoutMs: 6000,
          });
          return { ok: true, ms: Date.now() - t0 };
        } catch (err) {
          return {
            ok: false,
            ms: Date.now() - t0,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      };

      const [sina, yahoo, binance, okx, gate, bybit] = await Promise.all([
        probe('https://qt.gtimg.cn/q=usNVDA', { Referer: 'https://gu.qq.com/' }),
        probe('https://query2.finance.yahoo.com/v8/finance/chart/NVDA?interval=1d&range=5d', {
          Accept: 'application/json',
        }),
        probe('https://data-api.binance.vision/api/v3/ping', {
          Accept: 'application/json',
        }),
        probe('https://www.okx.com/api/v5/public/time', {
          Accept: 'application/json',
        }),
        probe('https://api.gateio.ws/api/v4/spot/time', {
          Accept: 'application/json',
        }),
        probe('https://api.bybit.com/v5/market/time', {
          Accept: 'application/json',
        }),
      ]);

      sendJson(200, { sina, yahoo, binance, okx, gate, bybit });
      return true;
    }

    // TypeSafe AI Jev (System One) proxy — strictly uses THIS user's encrypted Jev key & proxy
    if (parsed.pathname === '/api/jev/systemone' && req.method === 'POST') {
      const rawBody = await readRequestBody(req);
      const body = JSON.parse(rawBody || '{}');
      const endpoint = String(
        body.endpoint || vault.preferences.jevEndpoint || 'https://api.typesafe.ai/v1/systemone'
      ).trim();
      const apiKey = String(body.apiKey || vault.secrets.jevApiKey || '').trim();
      const model = String(body.model || vault.preferences.jevModel || 'jev-latest').trim();
      const state = body.state;
      const questions = body.questions;

      if (!apiKey) {
        sendJson(400, {
          error: '请先在「设置 → AI 分析引擎」中保存你的 TypeSafe AI (Jev) API Key',
        });
        return true;
      }
      if (!state || !questions) {
        sendJson(400, { error: 'Missing Jev state or questions' });
        return true;
      }

      const t0 = Date.now();
      const upstream = await safePostJson(
        endpoint,
        { model, state, questions },
        { Authorization: `Bearer ${apiKey}` },
        { proxyCfg: userProxy, timeoutMs: 15000 }
      );

      let parsedResp = {};
      try {
        parsedResp = JSON.parse(upstream.text);
      } catch {
        // ignore
      }

      if (upstream.status < 200 || upstream.status >= 300) {
        const errMsg =
          parsedResp?.error?.message ??
          (typeof parsedResp?.detail === 'string' ? parsedResp.detail : undefined) ??
          (typeof parsedResp?.message === 'string' ? parsedResp.message : undefined) ??
          upstream.text.slice(0, 200) ??
          `HTTP ${upstream.status}`;
        sendJson(upstream.status >= 400 ? upstream.status : 502, {
          error: `Jev 接口错误 (${upstream.status}): ${errMsg}`,
        });
        return true;
      }

      sendJson(200, { ...parsedResp, ms: Date.now() - t0 });
      return true;
    }

    // Fetch live available models from configured OpenAI / sub2api (Codex & Antigravity) / Claude / Gemini / DeepSeek gateway
    if (parsed.pathname === '/api/ai/models' && req.method === 'POST') {
      const rawBody = await readRequestBody(req);
      const body = JSON.parse(rawBody || '{}');
      const provider = String(body.provider || vault.preferences.aiProvider || 'openai').trim();
      const channel = getProviderChannelFromVault(vault, provider);
      const baseUrl = normalizeApiBase(body.baseUrl || channel.baseUrl || vault.preferences.aiBaseUrl || '');
      const protocol = String(body.protocol || channel.protocol || vault.preferences.aiProtocol || 'auto').trim();
      const apiKey = String(body.apiKey || getProviderApiKeyFromVault(vault, provider) || '').trim();
      if (!baseUrl) {
        sendJson(400, { error: '请先填写 API Base URL' });
        return true;
      }

      const headers = { Accept: 'application/json', 'anthropic-version': '2023-06-01' };
      if (apiKey) {
        headers['Authorization'] = `Bearer ${apiKey}`;
        headers['x-api-key'] = apiKey;
        headers['x-goog-api-key'] = apiKey;
      }

      const NON_CHAT_RE =
        /(^|[-_/])(tts|whisper|embedding|moderation|image|dall-e|audio|realtime|transcribe|diarize|sora|babbage|davinci|ada|curie|healthcare)($|[-_/0-9])/i;

      const parseModelList = (text) => {
        const json = JSON.parse(text || '{}');
        const rawList = Array.isArray(json?.data)
          ? json.data
          : Array.isArray(json?.models)
          ? json.models
          : [];
        return rawList
          .map((m) => String(m?.id || m?.name || '').replace(/^models\//, '').trim())
          .filter((id) => Boolean(id) && !NON_CHAT_RE.test(id));
      };

      const endpoints = isAntigravityMode(baseUrl, protocol)
        ? (() => {
            const agRoot = resolveAntigravityRoot(baseUrl);
            return [`${agRoot}/v1beta/models`, `${agRoot}/v1/models`];
          })()
        : [baseUrl.endsWith('/models') ? baseUrl : buildApiEndpoint(baseUrl, '/models')];

      const settled = await Promise.allSettled(
        endpoints.map((ep) =>
          safeFetchText(ep, headers, {
            retries: 0,
            timeoutMs: 12000,
            proxyCfg: userProxy,
          }).then(parseModelList)
        )
      );

      const collected = [];
      let lastErr = null;
      let anySuccess = false;
      for (const r of settled) {
        if (r.status === 'fulfilled') {
          anySuccess = true;
          collected.push(...r.value);
        } else {
          lastErr = r.reason;
        }
      }

      if (!anySuccess && lastErr) {
        throw lastErr;
      }

      sendJson(200, { models: Array.from(new Set(collected)).sort() });
      return true;
    }

    // Multi-protocol AI completion proxy (supports per-provider keys & OpenAI Chat / Responses / Claude / sub2api Antigravity / auto)
    if (parsed.pathname === '/api/ai/chat' && req.method === 'POST') {
      const rawBody = await readRequestBody(req);
      const body = JSON.parse(rawBody || '{}');
      const provider = String(body.provider || vault.preferences.aiProvider || 'openai').trim();
      const channel = getProviderChannelFromVault(vault, provider);
      const baseUrl = normalizeApiBase(body.baseUrl || channel.baseUrl || vault.preferences.aiBaseUrl || '');
      const apiKey = String(body.apiKey || getProviderApiKeyFromVault(vault, provider) || '').trim();
      const model = String(
        body.model || vault.preferences.aiModelStandard || vault.preferences.aiModel || ''
      ).trim();
      const protocol = String(body.protocol || channel.protocol || vault.preferences.aiProtocol || 'auto').trim();
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const temperature = typeof body.temperature === 'number' ? body.temperature : 0.3;

      if (!baseUrl || !model || messages.length === 0) {
        sendJson(400, { error: '请先在「设置 → AI 分析引擎」中保存对应服务商的 API 地址、模型与 Key' });
        return true;
      }

      const t0 = Date.now();
      const result = await executeAICompletion({
        baseUrl,
        apiKey,
        model,
        protocol,
        messages,
        temperature,
        userProxy,
        timeoutMs: 90000,
      });

      if (!result.ok) {
        sendJson(result.status >= 400 ? result.status : 502, {
          error: `AI 接口错误 (${result.status}): ${result.error}`,
        });
        return true;
      }

      sendJson(200, {
        content: result.content,
        reasoning: result.reasoning,
        model: result.model,
        ms: Date.now() - t0,
      });
      return true;
    }

    // 7x24 Server-side Quant Strategy Daemon endpoints (per authenticated Google account)
    if (parsed.pathname === '/api/quant/daemon' && req.method === 'GET') {
      ensureStrategyDaemonStarted();
      const paperAccount = normalizePaperAccount(vault.preferences?.paperAccount);
      sendJson(200, {
        daemon: getDaemonRuntimeStats(),
        tasks: Array.isArray(vault.serverTasks) ? vault.serverTasks : [],
        events: Array.isArray(vault.serverEvents) ? vault.serverEvents : [],
        paperAccount,
        riskGuard: evaluatePortfolioRiskGuard(paperAccount, vault.preferences?.portfolioRisk),
        priceAlerts: Array.isArray(vault.preferences?.priceAlerts)
          ? vault.preferences.priceAlerts
          : [],
        serverNewsLastAt: Number(vault.serverNewsState?.lastCollectedAt) || 0,
      });
      return true;
    }

    if (parsed.pathname === '/api/quant/tasks' && req.method === 'PUT') {
      ensureStrategyDaemonStarted();
      const rawBody = await readRequestBody(req);
      const body = JSON.parse(rawBody || '{}');
      const incoming = Array.isArray(body.tasks) ? body.tasks.slice(0, 30) : [];
      const nextVault = { ...vault, serverTasks: incoming };
      const saved = saveUserVault(user, nextVault);
      sendJson(200, {
        daemon: getDaemonRuntimeStats(),
        tasks: saved.serverTasks || [],
        events: saved.serverEvents || [],
      });
      return true;
    }

    if (parsed.pathname === '/api/quant/tasks/run-now' && req.method === 'POST') {
      ensureStrategyDaemonStarted();
      const rawBody = await readRequestBody(req);
      const body = JSON.parse(rawBody || '{}');
      const taskId = typeof body.taskId === 'string' ? body.taskId.trim() : '';
      const outcome = await runUserTasksNow(user, taskId);
      sendJson(200, outcome);
      return true;
    }

    if (parsed.pathname === '/api/quant/events' && req.method === 'DELETE') {
      const nextVault = { ...vault, serverEvents: [] };
      saveUserVault(user, nextVault);
      sendJson(200, { ok: true, events: [] });
      return true;
    }

    // Crypto Derivatives Alpha Scanner (Funding Rate + Open Interest + Momentum)
    if (parsed.pathname === '/api/crypto/scanner' && req.method === 'GET') {
      const force = parsed.searchParams.get('refresh') === '1';
      const scan = await scanCryptoDerivativesMarket(userProxy, { forceRefresh: force });
      sendJson(200, {
        provider: scan.provider,
        scannedAt: scan.scannedAt,
        totalTracked: scan.items.length,
        items: scan.items.slice(0, 40),
      });
      return true;
    }

    // Single Crypto Perpetual Derivatives Snapshot (Funding Rate + OI)
    if (parsed.pathname === '/api/crypto/derivatives' && req.method === 'GET') {
      const symbol = (parsed.searchParams.get('symbol') ?? '').trim().toUpperCase();
      if (!symbol) {
        sendJson(400, { error: 'Missing symbol' });
        return true;
      }
      const snap = await fetchCryptoDerivativesForVault(symbol, vault);
      sendJson(200, { symbol, data: snap });
      return true;
    }

    // Crypto Macro Sentiment & Market Structure (Fear & Greed + BTC vs Alts Regime)
    if (parsed.pathname === '/api/crypto/macro' && req.method === 'GET') {
      const macro = await fetchCryptoMacroOverview(userProxy);
      sendJson(200, macro);
      return true;
    }

    // Golden Dog (On-Chain Meme Coin) Radar (DexScreener live pools & momentum scoring)
    if (parsed.pathname === '/api/meme/radar' && req.method === 'GET') {
      const chain = (parsed.searchParams.get('chain') || 'all').trim().toLowerCase();
      const forceRefresh = parsed.searchParams.get('refresh') === '1';
      const fetchFn = (url) =>
        safeFetchText(url, { Accept: 'application/json' }, { retries: 0, proxyCfg: userProxy, timeoutMs: 9000 });
      const data = await scanGoldenDogs({ chain, forceRefresh }, fetchFn);
      sendJson(200, data);
      return true;
    }

    // Golden Dog Contract Inspect & Security Audit (DexScreener + RugCheck + GoPlus)
    if (parsed.pathname === '/api/meme/inspect' && req.method === 'GET') {
      const q = (parsed.searchParams.get('q') || '').trim();
      if (!q) {
        sendJson(400, { error: '请输入合约地址 (CA) 或币名' });
        return true;
      }
      const fetchFn = (url) =>
        safeFetchText(url, { Accept: 'application/json' }, { retries: 0, proxyCfg: userProxy, timeoutMs: 9000 });
      const result = await inspectMemeTokenByQuery(q, fetchFn);
      sendJson(200, result);
      return true;
    }

    // Golden Dog AI Narrative & Trade Plan Audit (uses configured L2/L1 AI model)
    if (parsed.pathname === '/api/meme/ai-audit' && req.method === 'POST') {
      const rawBody = await readRequestBody(req);
      const body = JSON.parse(rawBody || '{}');
      const token = body.token;
      const security = body.security;
      if (!token?.symbol) {
        sendJson(400, { error: '缺少待研判代币数据' });
        return true;
      }

      const messages = [
        {
          role: 'system',
          content: `你是一名一线链上 Meme 币（打金狗）老手与风控专家。请基于提供的实时链上盘口与合约安全体检报告，输出犀利、实战、不废话的中文《金狗冲锋研判》（不超过 320 字）：
1. **安全红绿灯**：先判定是否有貔貅/高税/增发/薄池等致命硬伤。
2. **盘口与资金结构**：点评池子深度、市值体量、5m/1h 买卖比与换手率，判断是真金狗吸筹还是拉高出货。
3. **实战策略建议**：明确给出「建议观望 / 轻仓试水 / 博弈右侧」结论，以及具体的**仓位上限、翻倍出本位、止损位**（注明链上土狗风险极高，仅作分析参考）。`,
        },
        {
          role: 'user',
          content: JSON.stringify({ token, security }, null, 2),
        },
      ];

      let aiResp = null;
      let lastErr = null;
      for (const slot of ['L2', 'L1', 'L3']) {
        try {
          aiResp = await callAIForVault(vault, slot, messages, 0.25);
          if (aiResp?.content) break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (!aiResp?.content) {
        sendJson(502, {
          error: `AI 金狗研判失败：${lastErr instanceof Error ? lastErr.message : '请先配置 AI Key'}`,
        });
        return true;
      }
      sendJson(200, {
        report: aiResp.content,
        model: aiResp.model,
        provider: aiResp.provider,
      });
      return true;
    }

    // Encrypted Exchange Bridge: Read-only Account, Positions & Recent Fills Sync (Bybit / OKX / Gate)
    if (parsed.pathname === '/api/exchange/account' && req.method === 'GET') {
      const exchangeId = String(vault.preferences?.exchangeId || 'bybit').trim();
      const testnet = vault.preferences?.exchangeTestnet !== false;
      const apiKey = String(vault.secrets?.exchangeApiKey || '').trim();
      const apiSecret = String(vault.secrets?.exchangeApiSecret || '').trim();
      const passphrase = String(vault.secrets?.exchangePassphrase || '').trim();
      const snap = await fetchExchangeAccountSnapshot(
        { exchangeId, apiKey, apiSecret, passphrase, testnet },
        (url, opts) => exchangeHttpRequest(url, opts, userProxy)
      );
      sendJson(200, snap);
      return true;
    }

    // Encrypted Exchange Bridge: User-Confirmed Capped Order Execution (enforces server-side maxOrderUsd)
    if (parsed.pathname === '/api/exchange/order' && req.method === 'POST') {
      const rawBody = await readRequestBody(req);
      const body = JSON.parse(rawBody || '{}');
      if (body.confirmed !== true) {
        sendJson(400, { error: '实盘/测试网下单必须显式勾选人工确认 (confirmed=true)' });
        return true;
      }
      const exchangeId = String(vault.preferences?.exchangeId || 'bybit').trim();
      const testnet = vault.preferences?.exchangeTestnet !== false;
      const maxOrderUsd = Math.max(5, Number(vault.preferences?.exchangeMaxOrderUsd) || 100);
      const apiKey = String(vault.secrets?.exchangeApiKey || '').trim();
      const apiSecret = String(vault.secrets?.exchangeApiSecret || '').trim();
      const passphrase = String(vault.secrets?.exchangePassphrase || '').trim();
      const orderRes = await placeCappedExchangeOrder(
        {
          exchangeId,
          apiKey,
          apiSecret,
          passphrase,
          testnet,
          symbol: body.symbol,
          side: body.side === 'short' ? 'short' : 'long',
          notionalUsd: Number(body.notionalUsd),
          maxOrderUsd,
          referencePrice: Number(body.referencePrice),
          orderType: body.orderType === 'limit' ? 'limit' : 'market',
          limitPrice: Number(body.limitPrice) || 0,
          leverage: Number(body.leverage) || 5,
          marginMode: body.marginMode === 'cross' ? 'cross' : 'isolated',
          stopLoss: Number(body.stopLoss) || 0,
          takeProfit: Number(body.takeProfit) || 0,
        },
        (url, opts) => exchangeHttpRequest(url, opts, userProxy)
      );
      sendJson(200, orderRes);
      return true;
    }

    // Encrypted Exchange Bridge: One-Click Reduce-Only Close Position
    if (parsed.pathname === '/api/exchange/close' && req.method === 'POST') {
      const rawBody = await readRequestBody(req);
      const body = JSON.parse(rawBody || '{}');
      const exchangeId = String(vault.preferences?.exchangeId || 'bybit').trim();
      const testnet = vault.preferences?.exchangeTestnet !== false;
      const apiKey = String(vault.secrets?.exchangeApiKey || '').trim();
      const apiSecret = String(vault.secrets?.exchangeApiSecret || '').trim();
      const passphrase = String(vault.secrets?.exchangePassphrase || '').trim();
      const closeRes = await closeExchangePosition(
        {
          exchangeId,
          apiKey,
          apiSecret,
          passphrase,
          testnet,
          symbol: body.symbol,
          side: body.side === 'short' ? 'short' : 'long',
          qty: Number(body.qty),
        },
        (url, opts) => exchangeHttpRequest(url, opts, userProxy)
      );
      sendJson(200, closeRes);
      return true;
    }

    // AI Trade Post-Mortem Review (diagnoses paper, backtest, or live exchange trades via L3/L2/L1)
    if (parsed.pathname === '/api/quant/review' && req.method === 'POST') {
      const rawBody = await readRequestBody(req);
      const body = JSON.parse(rawBody || '{}');
      const source =
        body.source === 'backtest'
          ? 'backtest'
          : body.source === 'exchange'
          ? 'exchange'
          : 'paper';
      const acct = normalizePaperAccount(vault.preferences?.paperAccount);

      const closedTrades =
        (source === 'backtest' || source === 'exchange') && Array.isArray(body.trades)
          ? body.trades.slice(0, 60).map((t) => ({
              symbol: t.symbol || body.symbol || 'CRYPTO',
              side: t.side || 'long',
              entryPrice: Number(t.entryPrice) || 0,
              exitPrice: Number(t.exitPrice) || 0,
              pnl: Number(t.pnl) || 0,
              pnlPct: Number(t.pnlPct) || 0,
              reason: t.exitReason || t.reason || source,
            }))
          : acct.history
              .filter((h) => h.action === 'close_long' || h.action === 'close_short')
              .slice(0, 60)
              .map((h) => ({
                symbol: h.symbol,
                side: h.action === 'close_long' ? 'long' : 'short',
                entryPrice: 0,
                exitPrice: Number(h.price) || 0,
                pnl: Number(h.pnl) || 0,
                pnlPct: Number(h.pnlPct) || 0,
                reason: h.reason || '',
              }));

      if (closedTrades.length === 0) {
        sendJson(400, { error: '暂无已平仓交易记录可供 AI 复盘，请先运行回测或完成至少 1 笔模拟盘平仓' });
        return true;
      }

      const wins = closedTrades.filter((t) => t.pnl > 0);
      const losses = closedTrades.filter((t) => t.pnl <= 0);
      const grossWin = wins.reduce((s, t) => s + t.pnl, 0);
      const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
      const winRate = (wins.length / closedTrades.length) * 100;
      const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0;
      const avgWinPct =
        wins.length > 0 ? wins.reduce((s, t) => s + t.pnlPct, 0) / wins.length : 0;
      const avgLossPct =
        losses.length > 0 ? losses.reduce((s, t) => s + t.pnlPct, 0) / losses.length : 0;

      const bySymbol = {};
      for (const t of closedTrades) {
        if (!bySymbol[t.symbol]) bySymbol[t.symbol] = { count: 0, pnl: 0, wins: 0 };
        bySymbol[t.symbol].count += 1;
        bySymbol[t.symbol].pnl += t.pnl;
        if (t.pnl > 0) bySymbol[t.symbol].wins += 1;
      }

      const statsSummary = {
        source,
        symbolContext: body.symbol || 'ALL',
        timeframe: body.timeframe || '',
        totalClosed: closedTrades.length,
        winRatePct: Number(winRate.toFixed(1)),
        profitFactor: Number(profitFactor.toFixed(2)),
        netPnl: Number((grossWin - grossLoss).toFixed(2)),
        avgWinPct: Number(avgWinPct.toFixed(2)),
        avgLossPct: Number(avgLossPct.toFixed(2)),
        bySymbol,
        recentTrades: closedTrades.slice(0, 25),
        openPositionsCount: acct.positions.length,
      };

      const reviewMessages = [
        {
          role: 'system',
          content: `你是一名顶级加密货币量化交易台风控总监（Quant PM）。请严格基于用户提供的真实成交统计与交易明细，输出简洁、犀利、可落地的中文《交易复盘与参数优化报告》：
1. **核心期望评估**：胜率、盈亏比、Profit Factor 是否具备正期望，主要利润/亏损来源是什么。
2. **最大漏损诊断**：指出最拖累净值的 2~3 个具体问题（例如止损过窄被扫、逆势做多、震荡市频繁磨损、某标的胜率极低等）。
3. **可执行参数调整建议**：给出可直接填入 OpenTape 策略实验室的具体参数建议（如是否开启收盘确认、EMA 趋势过滤周期、量能倍数、ATR 止损/止盈倍数、1R 保本/移动止盈、单笔风险 %）。
要求：直奔主题、用数据说话，不超过 450 字。`,
        },
        {
          role: 'user',
          content: JSON.stringify(statsSummary, null, 2),
        },
      ];

      let aiResp = null;
      let lastErr = null;
      for (const slot of ['L3', 'L2', 'L1']) {
        try {
          aiResp = await callAIForVault(vault, slot, reviewMessages, 0.25);
          if (aiResp?.content) break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (!aiResp?.content) {
        sendJson(502, {
          error: `AI 复盘调用失败：${lastErr instanceof Error ? lastErr.message : '请先配置 AI 服务商与 Key'}`,
        });
        return true;
      }

      sendJson(200, {
        report: aiResp.content,
        model: aiResp.model,
        provider: aiResp.provider,
        stats: statsSummary,
      });
      return true;
    }

    // Webhook signal push & test (delegated to shared dispatchWebhookForVault + cross-client deduplication)
    if (
      (parsed.pathname === '/api/webhook/send' || parsed.pathname === '/api/webhook/test') &&
      req.method === 'POST'
    ) {
      const rawBody = await readRequestBody(req);
      const body = JSON.parse(rawBody || '{}');
      const isTest = parsed.pathname === '/api/webhook/test';
      const dedupeKey = !isTest && typeof body.dedupeKey === 'string' ? body.dedupeKey.trim() : '';

      if (dedupeKey) {
        const pushed = Array.isArray(vault.serverNewsState?.pushedKeys)
          ? vault.serverNewsState.pushedKeys
          : [];
        if (pushed.includes(dedupeKey)) {
          sendJson(200, { ok: true, format: 'deduped', ms: 0, deduplicated: true });
          return true;
        }
      }

      const signal = isTest
        ? {
            type: 'ai_news',
            symbol: 'NVDA',
            market: 'us',
            sentiment: 'bullish',
            impactScore: 8,
            novelty: '测试信号',
            title: 'OpenTape Webhook 信号推送连通测试',
            summary: '这是一条来自 OpenTape AI 监控引擎的测试信号，说明你的 Webhook 通道已就绪。',
            reason: '后续当 AI 自动评分、7×24 策略、新闻监控或价格预警触发时，将自动按此格式实时推送。',
            source: 'OpenTape',
            tier: 'L1',
            model: 'Webhook Self-Test',
            url: resolvePublicOrigin(req),
          }
        : body.signal || {};

      try {
        const result = await dispatchWebhookForVault(vault, signal, {
          webhookUrl: body.webhookUrl,
          format: body.format,
          channel: body.channel,
          isTest,
        });
        if (dedupeKey) {
          const prevKeys = Array.isArray(vault.serverNewsState?.pushedKeys)
            ? vault.serverNewsState.pushedKeys
            : [];
          const nextState = {
            ...(vault.serverNewsState || {}),
            pushedKeys: [dedupeKey, ...prevKeys.filter((k) => k !== dedupeKey)].slice(0, 200),
          };
          saveUserVault(user, { ...vault, serverNewsState: nextState });
        }
        sendJson(200, result);
      } catch (err) {
        const status = err && typeof err === 'object' && 'httpStatus' in err ? err.httpStatus : 400;
        sendJson(status, { error: err instanceof Error ? err.message : 'Webhook 推送失败' });
      }
      return true;
    }

    // Proactive target news collection — strictly uses THIS user's encrypted Finnhub key & proxy
    if (parsed.pathname === '/api/news/collect' && req.method === 'POST') {
      const rawBody = await readRequestBody(req);
      const body = JSON.parse(rawBody || '{}');
      const targets = Array.isArray(body.targets) ? body.targets : [];
      const finnhubKey = String(body.finnhubKey || vault.secrets.finnhubKey || '').trim();
      const includeCnMacro = Boolean(body.includeCnMacro);
      if (targets.length === 0) {
        sendJson(200, { items: [], sources: [], fetchedAt: Math.floor(Date.now() / 1000) });
        return true;
      }
      const result = await collectTargetNews(targets, finnhubKey, includeCnMacro, userProxy);
      sendJson(200, result);
      return true;
    }

    // Multi-exchange Crypto REST proxy (Gate.io xStocks/Ondo + OKX + Binance + Bybit with automatic failover)
    if (parsed.pathname === '/api/crypto/klines') {
      const symbol = (parsed.searchParams.get('symbol') ?? '').trim().toUpperCase();
      const interval = (parsed.searchParams.get('interval') ?? '15m').trim();
      const limit = parsed.searchParams.get('limit') ?? '300';
      const preferred = (parsed.searchParams.get('provider') ?? 'auto').trim().toLowerCase();
      if (!symbol) {
        sendJson(400, { error: 'Missing symbol' });
        return true;
      }

      const order = getCryptoProviderOrder(preferred, symbol);
      const errors = [];
      for (const p of order) {
        try {
          if (p === 'gate') {
            const g = await fetchGateKlinesNormalized(symbol, interval, limit, userProxy);
            sendJson(200, { candles: g.candles, provider: p, resolvedPair: g.resolvedPair });
            return true;
          }
          let candles;
          if (p === 'okx') {
            candles = await fetchOKXKlinesNormalized(symbol, interval, limit, userProxy);
          } else if (p === 'bybit') {
            candles = await fetchBybitKlinesNormalized(symbol, interval, limit, userProxy);
          } else {
            candles = await fetchBinanceKlinesNormalized(symbol, interval, limit, userProxy);
          }
          sendJson(200, { candles, provider: p });
          return true;
        } catch (err) {
          errors.push(`${p}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      sendJson(502, { error: `加密货币 / 美股代币 K 线获取失败（${errors.join(' | ')}）` });
      return true;
    }

    if (parsed.pathname === '/api/crypto/tickers') {
      const symbolsParam = parsed.searchParams.get('symbols') ?? '';
      const preferred = (parsed.searchParams.get('provider') ?? 'auto').trim().toLowerCase();
      if (!symbolsParam) {
        sendJson(400, { error: 'Missing symbols' });
        return true;
      }
      const list = symbolsParam
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);

      const order = getCryptoProviderOrder(preferred);
      const merged = {};
      let remaining = [...list];
      let primaryProvider = null;
      const errors = [];

      // Query providers sequentially, filling in missing symbols (e.g. Binance for BTC/ETH + Gate for NVDAX/TSLAX)
      for (const p of order) {
        if (remaining.length === 0) break;
        try {
          let batch = {};
          if (p === 'okx') {
            batch = await fetchOKXTickersNormalized(remaining, userProxy);
          } else if (p === 'gate') {
            batch = await fetchGateTickersNormalized(remaining, userProxy);
          } else if (p === 'bybit') {
            batch = await fetchBybitTickersNormalized(remaining, userProxy);
          } else {
            batch = await fetchBinanceTickersNormalized(remaining, userProxy);
          }
          const foundKeys = Object.keys(batch);
          if (foundKeys.length > 0) {
            if (!primaryProvider) primaryProvider = p;
            Object.assign(merged, batch);
            remaining = remaining.filter((sym) => !merged[sym]);
          }
        } catch (err) {
          errors.push(`${p}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      if (Object.keys(merged).length > 0) {
        sendJson(200, { tickers: merged, provider: primaryProvider || order[0] });
        return true;
      }
      sendJson(502, { error: `加密货币行情获取失败（${errors.join(' | ')}）` });
      return true;
    }

    // China A-Share search (supports Chinese name, pinyin, or 6-digit code via Sina suggest)
    if (parsed.pathname === '/api/cn/search') {
      const q = (parsed.searchParams.get('q') ?? '').trim();
      const items = await searchSinaCNStocks(q, userProxy);
      sendJson(200, { items });
      return true;
    }

    // China A-Share batch quotes (Tencent Finance)
    if (parsed.pathname === '/api/cn/quotes') {
      const symbolsParam = parsed.searchParams.get('symbols') ?? '';
      const symbols = symbolsParam
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      if (symbols.length === 0) {
        sendJson(400, { error: 'Missing symbols parameter' });
        return true;
      }
      const tickers = await fetchTencentCNQuotes(symbols, userProxy);
      sendJson(200, { tickers, provider: 'tencent' });
      return true;
    }

    // China A-Share K-lines (Tencent primary + Sina automatic failover)
    if (parsed.pathname === '/api/cn/klines') {
      const symbol = normalizeAShareCode(parsed.searchParams.get('symbol') ?? '');
      const tf = (parsed.searchParams.get('tf') ?? '15m').trim();
      if (!symbol) {
        sendJson(400, { error: 'Missing symbol parameter' });
        return true;
      }

      const errors = [];
      for (const p of ['tencent', 'sina']) {
        try {
          const candles =
            p === 'tencent'
              ? await fetchTencentCNKlines(symbol, tf, userProxy)
              : await fetchSinaCNKlines(symbol, tf, userProxy);

          let ticker = undefined;
          try {
            const qMap = await fetchTencentCNQuotes([symbol], userProxy);
            ticker = qMap[symbol];
          } catch {
            // optional quote attach
          }
          sendJson(200, { candles, ticker, provider: p });
          return true;
        } catch (err) {
          errors.push(`${p}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      sendJson(502, { error: `A 股行情获取失败（${errors.join(' | ')}）` });
      return true;
    }

    // US stock batch quotes — uses THIS user's proxy
    if (parsed.pathname === '/api/us/quotes') {
      const symbolsParam = parsed.searchParams.get('symbols') ?? '';
      const symbols = symbolsParam
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      if (symbols.length === 0) {
        sendJson(400, { error: 'Missing symbols parameter' });
        return true;
      }
      const tickers = await fetchTencentQuotes(symbols, userProxy);
      sendJson(200, { tickers, provider: 'tencent' });
      return true;
    }

    // US stock K-lines — uses THIS user's proxy
    if (parsed.pathname === '/api/us/klines') {
      const symbol = (parsed.searchParams.get('symbol') ?? '').trim().toUpperCase();
      const tf = (parsed.searchParams.get('tf') ?? '15m').trim();
      const preferred = parsed.searchParams.get('provider') ?? 'sina';
      if (!symbol) {
        sendJson(400, { error: 'Missing symbol parameter' });
        return true;
      }

      const errors = [];
      const providers =
        preferred === 'yahoo' ? ['yahoo', 'sina', 'tencent'] : ['sina', 'tencent', 'yahoo'];

      for (const p of providers) {
        try {
          let candles;
          if (p === 'sina') {
            candles = await fetchSinaUSKlines(symbol, tf, userProxy);
          } else if (p === 'tencent') {
            if (tf !== '1d' && tf !== '1w') continue;
            candles = await fetchTencentDailyOrWeeklyKlines(symbol, tf, userProxy);
          } else {
            candles = await fetchYahooUSKlines(symbol, tf, userProxy);
          }

          let ticker = undefined;
          try {
            const qMap = await fetchTencentQuotes([symbol], userProxy);
            ticker = qMap[symbol];
          } catch {
            // Optional quote attach
          }

          sendJson(200, { candles, ticker, provider: p });
          return true;
        } catch (err) {
          errors.push(`${p}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      sendJson(502, { error: `美股行情获取失败（${errors.join(' | ')}）` });
      return true;
    }

    return false;
  } catch (err) {
    sendJson(500, {
      error: err instanceof Error ? err.message : 'Internal proxy error',
    });
    return true;
  }
}
