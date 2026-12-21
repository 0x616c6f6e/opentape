import { Candle, DEFAULT_CRYPTO_SYMBOLS, TickerData, Timeframe } from '../types/market';

const REST_ENDPOINTS = [
  'https://data-api.binance.vision/api/v3',
  'https://api.binance.com/api/v3',
];

const WS_ENDPOINTS = [
  'wss://data-stream.binance.vision',
  'wss://stream.binance.com:9443',
];

async function fetchWithTimeout(url: string, timeoutMs = 6000): Promise<Response> {
  const controller = new AbortController();
  const id = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    window.clearTimeout(id);
  }
}

function parseRawKlines(raw: unknown[][]): Candle[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('Empty kline response');
  }
  return raw.map((item) => ({
    time: Math.floor(Number(item[0]) / 1000),
    open: parseFloat(String(item[1])),
    high: parseFloat(String(item[2])),
    low: parseFloat(String(item[3])),
    close: parseFloat(String(item[4])),
    volume: parseFloat(String(item[5])),
  }));
}

export async function fetchBinanceKlines(
  symbol: string,
  timeframe: Timeframe,
  limit = 400,
  preferServerProxy = false
): Promise<Candle[]> {
  const proxyUrl = `/api/crypto/klines?symbol=${encodeURIComponent(
    symbol
  )}&interval=${timeframe}&limit=${limit}`;

  const directUrls = REST_ENDPOINTS.map(
    (base) => `${base}/klines?symbol=${encodeURIComponent(symbol)}&interval=${timeframe}&limit=${limit}`
  );

  // If HTTP proxy is enabled in Settings, route through our Vite server proxy first
  const urls = preferServerProxy ? [proxyUrl, ...directUrls] : [...directUrls, proxyUrl];

  let lastError: unknown;
  for (const url of urls) {
    try {
      const res = await fetchWithTimeout(url, 6000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw: unknown[][] = await res.json();
      return parseRawKlines(raw);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError ?? new Error('Unable to fetch Binance klines');
}

export async function fetchBinanceTickers(
  symbols: string[] = DEFAULT_CRYPTO_SYMBOLS.map((s) => s.symbol),
  preferServerProxy = false
): Promise<Record<string, TickerData>> {
  const encoded = encodeURIComponent(JSON.stringify(symbols));
  const proxyUrl = `/api/crypto/tickers?symbols=${encodeURIComponent(symbols.join(','))}`;
  const directUrls = REST_ENDPOINTS.map((base) => `${base}/ticker/24hr?symbols=${encoded}`);

  const urls = preferServerProxy ? [proxyUrl, ...directUrls] : [...directUrls, proxyUrl];

  let lastError: unknown;
  for (const url of urls) {
    try {
      const res = await fetchWithTimeout(url, 6000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const list: Array<{
        symbol: string;
        lastPrice: string;
        priceChange: string;
        priceChangePercent: string;
        highPrice: string;
        lowPrice: string;
        volume: string;
        quoteVolume: string;
      }> = await res.json();

      const map: Record<string, TickerData> = {};
      for (const item of list) {
        map[item.symbol] = {
          symbol: item.symbol,
          price: parseFloat(item.lastPrice),
          change24h: parseFloat(item.priceChange),
          changePercent24h: parseFloat(item.priceChangePercent),
          high24h: parseFloat(item.highPrice),
          low24h: parseFloat(item.lowPrice),
          volume24h: parseFloat(item.volume),
          quoteVolume24h: parseFloat(item.quoteVolume),
        };
      }
      return map;
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError ?? new Error('Unable to fetch Binance tickers');
}

export function subscribeBinanceKline(
  symbol: string,
  timeframe: Timeframe,
  callbacks: {
    onCandle: (candle: Candle) => void;
    onOpen?: () => void;
    onError?: () => void;
  }
): () => void {
  let closed = false;
  let ws: WebSocket | null = null;
  let endpointIndex = 0;
  let retryTimer: number | null = null;
  let connectTimeout: number | null = null;

  const connect = () => {
    if (closed) return;
    const base = WS_ENDPOINTS[endpointIndex % WS_ENDPOINTS.length];
    const url = `${base}/ws/${symbol.toLowerCase()}@kline_${timeframe}`;

    try {
      ws = new WebSocket(url);
    } catch {
      callbacks.onError?.();
      return;
    }

    let opened = false;
    connectTimeout = window.setTimeout(() => {
      if (!opened && ws && ws.readyState !== WebSocket.OPEN) {
        ws.close();
      }
    }, 5000);

    ws.onopen = () => {
      opened = true;
      if (connectTimeout) window.clearTimeout(connectTimeout);
      callbacks.onOpen?.();
    };

    ws.onmessage = (event) => {
      if (closed) return;
      try {
        const msg = JSON.parse(event.data);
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
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onerror = () => {
      // Handled in onclose
    };

    ws.onclose = () => {
      if (connectTimeout) window.clearTimeout(connectTimeout);
      if (closed) return;
      endpointIndex++;
      if (endpointIndex >= WS_ENDPOINTS.length * 2) {
        callbacks.onError?.();
        return;
      }
      retryTimer = window.setTimeout(connect, 1500);
    };
  };

  connect();

  return () => {
    closed = true;
    if (retryTimer) window.clearTimeout(retryTimer);
    if (connectTimeout) window.clearTimeout(connectTimeout);
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      ws.close();
    }
  };
}

export function subscribeBinanceMiniTickers(
  symbols: string[],
  onTicker: (symbol: string, partial: Partial<TickerData>) => void
): () => void {
  let closed = false;
  let ws: WebSocket | null = null;
  const streams = symbols.map((s) => `${s.toLowerCase()}@miniTicker`).join('/');
  const url = `${WS_ENDPOINTS[0]}/stream?streams=${streams}`;

  try {
    ws = new WebSocket(url);
    ws.onmessage = (event) => {
      if (closed) return;
      try {
        const payload = JSON.parse(event.data);
        const d = payload?.data;
        if (!d?.s) return;
        const close = parseFloat(d.c);
        const open = parseFloat(d.o);
        const change24h = close - open;
        const changePercent24h = open > 0 ? (change24h / open) * 100 : 0;
        onTicker(d.s, {
          price: close,
          change24h,
          changePercent24h,
          high24h: parseFloat(d.h),
          low24h: parseFloat(d.l),
          volume24h: parseFloat(d.v),
          quoteVolume24h: parseFloat(d.q),
        });
      } catch {
        // ignore
      }
    };
  } catch {
    // ignore
  }

  return () => {
    closed = true;
    if (ws) {
      ws.onmessage = null;
      ws.close();
    }
  };
}
