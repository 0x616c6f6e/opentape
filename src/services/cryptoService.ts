import { Candle, DEFAULT_CRYPTO_SYMBOLS, TickerData, Timeframe } from '../types/market';

export type CryptoProvider = 'auto' | 'okx' | 'gate' | 'binance' | 'bybit';
export type ResolvedCryptoExchange = 'okx' | 'gate' | 'binance' | 'bybit';

export const CRYPTO_PROVIDER_LABELS: Record<CryptoProvider, string> = {
  auto: '自动回退',
  okx: 'OKX',
  gate: 'Gate.io',
  binance: '币安',
  bybit: 'Bybit',
};

export const CRYPTO_EXCHANGE_DISPLAY: Record<ResolvedCryptoExchange, string> = {
  okx: 'OKX',
  gate: 'Gate.io',
  binance: '币安',
  bybit: 'Bybit',
};

function splitPair(symbol: string): { base: string; quote: string } {
  const clean = symbol.trim().toUpperCase();
  for (const q of ['USDT', 'USDC', 'FDUSD', 'BUSD', 'BTC', 'ETH', 'USD']) {
    if (clean.endsWith(q) && clean.length > q.length) {
      return { base: clean.slice(0, -q.length), quote: q };
    }
  }
  return { base: clean, quote: 'USDT' };
}

export async function fetchCryptoKlines(
  symbol: string,
  timeframe: Timeframe,
  limit = 300,
  provider: CryptoProvider = 'auto'
): Promise<{ candles: Candle[]; provider: ResolvedCryptoExchange; resolvedPair?: string }> {
  const url = `/api/crypto/klines?symbol=${encodeURIComponent(
    symbol
  )}&interval=${encodeURIComponent(timeframe)}&limit=${limit}&provider=${encodeURIComponent(
    provider
  )}`;

  const res = await fetch(url, { credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      (data as { error?: string })?.error ?? `加密货币 K 线加载失败 (HTTP ${res.status})`
    );
  }
  const candles = (data as { candles?: Candle[] }).candles;
  if (!Array.isArray(candles) || candles.length === 0) {
    throw new Error('返回空 K 线数据');
  }
  const resolved = ((data as { provider?: ResolvedCryptoExchange }).provider ||
    'binance') as ResolvedCryptoExchange;
  const resolvedPair = (data as { resolvedPair?: string }).resolvedPair;
  return { candles, provider: resolved, resolvedPair };
}

export async function fetchCryptoTickers(
  symbols: string[] = DEFAULT_CRYPTO_SYMBOLS.map((s) => s.symbol),
  provider: CryptoProvider = 'auto'
): Promise<{ tickers: Record<string, TickerData>; provider: ResolvedCryptoExchange }> {
  if (symbols.length === 0) {
    return { tickers: {}, provider: 'binance' };
  }
  const url = `/api/crypto/tickers?symbols=${encodeURIComponent(
    symbols.join(',')
  )}&provider=${encodeURIComponent(provider)}`;
  const res = await fetch(url, { credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      (data as { error?: string })?.error ?? `加密货币行情加载失败 (HTTP ${res.status})`
    );
  }
  return {
    tickers: (data as { tickers?: Record<string, TickerData> }).tickers ?? {},
    provider: ((data as { provider?: ResolvedCryptoExchange }).provider ||
      'binance') as ResolvedCryptoExchange,
  };
}

/**
 * Real-time K-line stream for OKX / Gate.io / Bybit / Binance.
 * Automatically falls back to server-proxied REST polling (4s) if browser WebSocket cannot connect.
 */
export function subscribeCryptoKline(
  symbol: string,
  timeframe: Timeframe,
  exchange: ResolvedCryptoExchange,
  callbacks: {
    onCandle: (candle: Candle) => void;
    onOpen?: (mode: 'ws' | 'poll') => void;
    onError?: () => void;
  },
  resolvedPair?: string
): () => void {
  let closed = false;
  let ws: WebSocket | null = null;
  let pingTimer: number | null = null;
  let connectTimeout: number | null = null;
  let pollTimer: number | null = null;

  const startPollingFallback = () => {
    if (closed || pollTimer !== null) return;
    callbacks.onOpen?.('poll');
    const tick = async () => {
      if (closed) return;
      try {
        const res = await fetchCryptoKlines(symbol, timeframe, 5, exchange);
        if (closed) return;
        const latest = res.candles[res.candles.length - 1];
        if (latest) callbacks.onCandle(latest);
      } catch {
        // silent retry next interval
      }
    };
    pollTimer = window.setInterval(tick, 4000);
  };

  const cleanupWs = () => {
    if (pingTimer !== null) {
      window.clearInterval(pingTimer);
      pingTimer = null;
    }
    if (connectTimeout !== null) {
      window.clearTimeout(connectTimeout);
      connectTimeout = null;
    }
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {
        // ignore
      }
      ws = null;
    }
  };

  const { base, quote } = splitPair(symbol);

  const connect = () => {
    if (closed) return;
    let wsUrl = '';
    if (exchange === 'binance') {
      wsUrl = `wss://data-stream.binance.vision/ws/${symbol.toLowerCase()}@kline_${timeframe}`;
    } else if (exchange === 'okx') {
      wsUrl = 'wss://ws.okx.com:8443/ws/v5/business';
    } else if (exchange === 'gate') {
      wsUrl = 'wss://api.gateio.ws/ws/v4/';
    } else {
      wsUrl = 'wss://stream.bybit.com/v5/public/spot';
    }

    try {
      ws = new WebSocket(wsUrl);
    } catch {
      startPollingFallback();
      return;
    }

    let opened = false;
    connectTimeout = window.setTimeout(() => {
      if (!opened) {
        cleanupWs();
        startPollingFallback();
      }
    }, 5000);

    ws.onopen = () => {
      opened = true;
      if (connectTimeout !== null) {
        window.clearTimeout(connectTimeout);
        connectTimeout = null;
      }
      if (!ws || closed) return;

      if (exchange === 'okx') {
        const barMap: Record<Timeframe, string> = {
          '1m': '1m',
          '5m': '5m',
          '15m': '15m',
          '1h': '1H',
          '4h': '4H',
          '1d': '1Dutc',
          '1w': '1Wutc',
        };
        ws.send(
          JSON.stringify({
            op: 'subscribe',
            args: [{ channel: `candle${barMap[timeframe]}`, instId: `${base}-${quote}` }],
          })
        );
        pingTimer = window.setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) ws.send('ping');
        }, 20000);
      } else if (exchange === 'gate') {
        const tfMap: Record<Timeframe, string> = {
          '1m': '1m',
          '5m': '5m',
          '15m': '15m',
          '1h': '1h',
          '4h': '4h',
          '1d': '1d',
          '1w': '7d',
        };
        ws.send(
          JSON.stringify({
            time: Math.floor(Date.now() / 1000),
            channel: 'spot.candlesticks',
            event: 'subscribe',
            payload: [tfMap[timeframe], resolvedPair || `${base}_${quote}`],
          })
        );
        pingTimer = window.setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                time: Math.floor(Date.now() / 1000),
                channel: 'spot.ping',
              })
            );
          }
        }, 20000);
      } else if (exchange === 'bybit') {
        const tfMap: Record<Timeframe, string> = {
          '1m': '1',
          '5m': '5',
          '15m': '15',
          '1h': '60',
          '4h': '240',
          '1d': 'D',
          '1w': 'W',
        };
        ws.send(
          JSON.stringify({
            op: 'subscribe',
            args: [`kline.${tfMap[timeframe]}.${symbol}`],
          })
        );
        pingTimer = window.setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: 'ping' }));
        }, 20000);
      }

      callbacks.onOpen?.('ws');
    };

    ws.onmessage = (event) => {
      if (closed || typeof event.data !== 'string' || event.data === 'pong') return;
      try {
        const msg = JSON.parse(event.data);
        if (exchange === 'binance') {
          const k = msg?.k;
          if (!k) return;
          callbacks.onCandle({
            time: Math.floor(Number(k.t) / 1000),
            open: parseFloat(k.o),
            high: parseFloat(k.h),
            low: parseFloat(k.l),
            close: parseFloat(k.c),
            volume: parseFloat(k.v),
          });
        } else if (exchange === 'okx') {
          const row = Array.isArray(msg?.data) ? msg.data[0] : null;
          if (!Array.isArray(row) || row.length < 6) return;
          callbacks.onCandle({
            time: Math.floor(Number(row[0]) / 1000),
            open: parseFloat(row[1]),
            high: parseFloat(row[2]),
            low: parseFloat(row[3]),
            close: parseFloat(row[4]),
            volume: parseFloat(row[5]),
          });
        } else if (exchange === 'gate') {
          if (msg?.channel !== 'spot.candlesticks' || msg?.event !== 'update') return;
          const r = msg?.result;
          if (!r || !r.t) return;
          callbacks.onCandle({
            time: Number(r.t),
            open: parseFloat(r.o),
            high: parseFloat(r.h),
            low: parseFloat(r.l),
            close: parseFloat(r.c),
            volume: parseFloat(r.a ?? r.v ?? '0'),
          });
        } else if (exchange === 'bybit') {
          const row = Array.isArray(msg?.data) ? msg.data[0] : null;
          if (!row || !row.start) return;
          callbacks.onCandle({
            time: Math.floor(Number(row.start) / 1000),
            open: parseFloat(row.open),
            high: parseFloat(row.high),
            low: parseFloat(row.low),
            close: parseFloat(row.close),
            volume: parseFloat(row.volume),
          });
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onerror = () => {
      // handled in onclose
    };

    ws.onclose = () => {
      cleanupWs();
      if (!closed) {
        startPollingFallback();
      }
    };
  };

  connect();

  return () => {
    closed = true;
    cleanupWs();
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  };
}

/**
 * Multi-exchange real-time Watchlist ticker subscription (WebSocket + 15s server fallback sync).
 */
export function subscribeCryptoWatchlistTickers(
  symbols: string[],
  exchange: ResolvedCryptoExchange,
  onTicker: (symbol: string, partial: Partial<TickerData>) => void
): () => void {
  if (symbols.length === 0) return () => {};
  let closed = false;
  let ws: WebSocket | null = null;
  let pingTimer: number | null = null;

  const instToSym = new Map<string, string>();
  const gateToSym = new Map<string, string>();
  for (const s of symbols) {
    const { base, quote } = splitPair(s);
    instToSym.set(`${base}-${quote}`, s);
    gateToSym.set(`${base}_${quote}`, s);
  }

  try {
    if (exchange === 'binance') {
      const streams = symbols.map((s) => `${s.toLowerCase()}@miniTicker`).join('/');
      ws = new WebSocket(`wss://data-stream.binance.vision/stream?streams=${streams}`);
    } else if (exchange === 'okx') {
      ws = new WebSocket('wss://ws.okx.com:8443/ws/v5/public');
    } else if (exchange === 'gate') {
      ws = new WebSocket('wss://api.gateio.ws/ws/v4/');
    } else {
      ws = new WebSocket('wss://stream.bybit.com/v5/public/spot');
    }

    ws.onopen = () => {
      if (!ws || closed) return;
      if (exchange === 'okx') {
        ws.send(
          JSON.stringify({
            op: 'subscribe',
            args: Array.from(instToSym.keys()).map((instId) => ({
              channel: 'tickers',
              instId,
            })),
          })
        );
        pingTimer = window.setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) ws.send('ping');
        }, 20000);
      } else if (exchange === 'gate') {
        ws.send(
          JSON.stringify({
            time: Math.floor(Date.now() / 1000),
            channel: 'spot.tickers',
            event: 'subscribe',
            payload: Array.from(gateToSym.keys()),
          })
        );
        pingTimer = window.setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                time: Math.floor(Date.now() / 1000),
                channel: 'spot.ping',
              })
            );
          }
        }, 20000);
      } else if (exchange === 'bybit') {
        ws.send(
          JSON.stringify({
            op: 'subscribe',
            args: symbols.slice(0, 10).map((s) => `tickers.${s}`),
          })
        );
        pingTimer = window.setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ op: 'ping' }));
        }, 20000);
      }
    };

    ws.onmessage = (event) => {
      if (closed || typeof event.data !== 'string' || event.data === 'pong') return;
      try {
        const msg = JSON.parse(event.data);
        if (exchange === 'binance') {
          const d = msg?.data;
          if (!d?.s) return;
          const close = parseFloat(d.c);
          const open = parseFloat(d.o);
          const change24h = close - open;
          onTicker(d.s, {
            price: close,
            change24h,
            changePercent24h: open > 0 ? (change24h / open) * 100 : 0,
            high24h: parseFloat(d.h),
            low24h: parseFloat(d.l),
            volume24h: parseFloat(d.v),
            quoteVolume24h: parseFloat(d.q),
          });
        } else if (exchange === 'okx') {
          const item = Array.isArray(msg?.data) ? msg.data[0] : null;
          if (!item?.instId) return;
          const sym = instToSym.get(item.instId);
          if (!sym) return;
          const price = parseFloat(item.last);
          const open24h = parseFloat(item.open24h);
          const change24h = price - open24h;
          onTicker(sym, {
            price,
            change24h,
            changePercent24h: open24h > 0 ? (change24h / open24h) * 100 : 0,
            high24h: parseFloat(item.high24h),
            low24h: parseFloat(item.low24h),
            volume24h: parseFloat(item.vol24h),
            quoteVolume24h: parseFloat(item.volCcy24h),
          });
        } else if (exchange === 'gate') {
          if (msg?.channel !== 'spot.tickers' || msg?.event !== 'update') return;
          const r = msg?.result;
          if (!r?.currency_pair) return;
          const sym = gateToSym.get(r.currency_pair);
          if (!sym) return;
          const price = parseFloat(r.last);
          const pct = parseFloat(r.change_percentage) || 0;
          const openApprox = pct !== -100 ? price / (1 + pct / 100) : price;
          onTicker(sym, {
            price,
            change24h: price - openApprox,
            changePercent24h: pct,
            high24h: parseFloat(r.high_24h),
            low24h: parseFloat(r.low_24h),
            volume24h: parseFloat(r.base_volume),
            quoteVolume24h: parseFloat(r.quote_volume),
          });
        } else if (exchange === 'bybit') {
          const d = msg?.data;
          if (!d?.symbol) return;
          const price = parseFloat(d.lastPrice);
          const pct = (parseFloat(d.price24hPcnt) || 0) * 100;
          const prev = parseFloat(d.prevPrice24h);
          onTicker(d.symbol, {
            price,
            change24h: Number.isFinite(prev) ? price - prev : 0,
            changePercent24h: pct,
            high24h: parseFloat(d.highPrice24h),
            low24h: parseFloat(d.lowPrice24h),
            volume24h: parseFloat(d.volume24h),
            quoteVolume24h: parseFloat(d.turnover24h),
          });
        }
      } catch {
        // ignore
      }
    };
  } catch {
    // ignore WS init failures
  }

  // Gentle 15s server-proxied fallback refresh so watchlist never freezes if browser WS is blocked
  const pollTimer = window.setInterval(() => {
    if (closed) return;
    fetchCryptoTickers(symbols, exchange)
      .then((res) => {
        if (closed) return;
        for (const [sym, t] of Object.entries(res.tickers)) {
          onTicker(sym, t);
        }
      })
      .catch(() => {});
  }, 15000);

  return () => {
    closed = true;
    window.clearInterval(pollTimer);
    if (pingTimer !== null) window.clearInterval(pingTimer);
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.close();
    }
  };
}
