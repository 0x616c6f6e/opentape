import {
  Candle,
  SymbolInfo,
  TickerData,
  Timeframe,
} from '../types/market';

export type USProvider = 'sina' | 'yahoo';

export interface USKlineResult {
  candles: Candle[];
  ticker?: TickerData;
  provider: 'sina' | 'tencent' | 'yahoo';
}

export interface FinnhubTradeTick {
  symbol: string;
  price: number;
  volume: number;
  timestampMs: number;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 10000): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as { error?: string })?.error ?? `HTTP ${res.status}`);
    }
    return data as T;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchUSStockKlines(
  symbol: string,
  timeframe: Timeframe,
  preferredProvider: USProvider = 'sina'
): Promise<USKlineResult> {
  const url = `/api/us/klines?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(
    timeframe
  )}&provider=${encodeURIComponent(preferredProvider)}`;
  const data = await fetchJsonWithTimeout<USKlineResult>(url, 12000);
  if (!Array.isArray(data.candles) || data.candles.length === 0) {
    throw new Error(`未获取到 ${symbol} 的 K 线数据`);
  }
  return data;
}

export async function fetchUSStockTickers(
  symbols: SymbolInfo[]
): Promise<{ tickers: Record<string, TickerData>; provider: string }> {
  const list = symbols.map((s) => s.symbol).join(',');
  const url = `/api/us/quotes?symbols=${encodeURIComponent(list)}`;
  const data = await fetchJsonWithTimeout<{
    tickers: Record<string, TickerData>;
    provider: string;
  }>(url, 10000);
  return data;
}

/**
 * Poll live upstream K-lines for the active US stock at the configured interval.
 */
export function subscribeUSStockPolling(
  symbol: string,
  timeframe: Timeframe,
  lastCandle: Candle,
  provider: USProvider,
  refreshSeconds: number,
  callbacks: {
    onCandle: (candle: Candle) => void;
    onTicker?: (ticker: TickerData) => void;
    onError?: (err: string) => void;
  }
): () => void {
  if (refreshSeconds <= 0) return () => {};

  let closed = false;
  let current: Candle = { ...lastCandle };

  const pollTimer = window.setInterval(async () => {
    if (closed) return;
    try {
      const fresh = await fetchUSStockKlines(symbol, timeframe, provider);
      if (closed) return;
      const latest = fresh.candles[fresh.candles.length - 1];
      if (latest && latest.time >= current.time) {
        current = latest;
        callbacks.onCandle(latest);
      }
      if (fresh.ticker) {
        callbacks.onTicker?.(fresh.ticker);
      }
    } catch (err) {
      if (!closed) {
        callbacks.onError?.(err instanceof Error ? err.message : '行情刷新失败');
      }
    }
  }, refreshSeconds * 1000);

  return () => {
    closed = true;
    window.clearInterval(pollTimer);
  };
}

/**
 * Single shared Finnhub WebSocket connection for ALL US watchlist symbols + active chart.
 * Respects Finnhub free-tier 1-connection limit and auto-reconnects gracefully.
 */
export function subscribeFinnhubTrades(
  symbols: string[],
  apiKey: string,
  callbacks: {
    onTrades: (trades: FinnhubTradeTick[]) => void;
    onStatus?: (connected: boolean) => void;
  }
): () => void {
  const token = apiKey.trim();
  if (!token || symbols.length === 0) {
    callbacks.onStatus?.(false);
    return () => {};
  }

  let closed = false;
  let ws: WebSocket | null = null;
  let retryTimer: number | null = null;
  let retryDelay = 2000;
  const uniqueSyms = Array.from(new Set(symbols.map((s) => s.toUpperCase()))).slice(0, 45);

  const connect = () => {
    if (closed) return;
    try {
      ws = new WebSocket(`wss://ws.finnhub.io?token=${encodeURIComponent(token)}`);
    } catch {
      callbacks.onStatus?.(false);
      return;
    }

    ws.onopen = () => {
      if (closed) return;
      retryDelay = 2000;
      callbacks.onStatus?.(true);
      for (const sym of uniqueSyms) {
        try {
          ws?.send(JSON.stringify({ type: 'subscribe', symbol: sym }));
        } catch {
          // ignore
        }
      }
    };

    ws.onmessage = (event) => {
      if (closed) return;
      try {
        const msg = JSON.parse(event.data);
        if (msg?.type === 'trade' && Array.isArray(msg.data) && msg.data.length > 0) {
          const parsed: FinnhubTradeTick[] = [];
          for (const item of msg.data) {
            const price = Number(item.p);
            const volume = Number(item.v) || 0;
            const timestampMs = Number(item.t);
            const symbol = String(item.s ?? '').toUpperCase();
            if (symbol && Number.isFinite(price) && price > 0 && Number.isFinite(timestampMs)) {
              parsed.push({ symbol, price, volume, timestampMs });
            }
          }
          if (parsed.length > 0) {
            callbacks.onTrades(parsed);
          }
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onerror = () => {
      // Handled in onclose
    };

    ws.onclose = () => {
      callbacks.onStatus?.(false);
      if (closed) return;
      retryTimer = window.setTimeout(() => {
        retryDelay = Math.min(30000, retryDelay * 1.6);
        connect();
      }, retryDelay);
    };
  };

  connect();

  return () => {
    closed = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          for (const sym of uniqueSyms) {
            ws.send(JSON.stringify({ type: 'unsubscribe', symbol: sym }));
          }
        }
      } catch {
        // ignore
      }
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      ws.close();
    }
    callbacks.onStatus?.(false);
  };
}
