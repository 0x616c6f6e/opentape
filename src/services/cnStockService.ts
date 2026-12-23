import {
  Candle,
  DEFAULT_CN_SYMBOLS,
  registerDynamicSymbolInfo,
  SymbolInfo,
  TickerData,
  Timeframe,
} from '../types/market';

export async function fetchCNStockKlines(
  symbol: string,
  timeframe: Timeframe
): Promise<{ candles: Candle[]; ticker?: TickerData; provider: 'tencent' | 'sina' }> {
  const url = `/api/cn/klines?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(
    timeframe
  )}`;
  const res = await fetch(url, { credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      (data as { error?: string })?.error ?? `A 股 K 线加载失败 (HTTP ${res.status})`
    );
  }
  const candles = (data as { candles?: Candle[] }).candles;
  if (!Array.isArray(candles) || candles.length === 0) {
    throw new Error('A 股返回空 K 线数据');
  }
  return {
    candles,
    ticker: (data as { ticker?: TickerData }).ticker,
    provider: ((data as { provider?: 'tencent' | 'sina' }).provider || 'tencent') as
      | 'tencent'
      | 'sina',
  };
}

export async function fetchCNStockTickers(
  symbols: SymbolInfo[] = DEFAULT_CN_SYMBOLS
): Promise<{ tickers: Record<string, TickerData>; provider: string }> {
  if (symbols.length === 0) return { tickers: {}, provider: 'tencent' };
  const query = symbols.map((s) => s.symbol).join(',');
  const res = await fetch(`/api/cn/quotes?symbols=${encodeURIComponent(query)}`, {
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `A 股行情加载失败 (HTTP ${res.status})`);
  }
  return {
    tickers: (data as { tickers?: Record<string, TickerData> }).tickers ?? {},
    provider: (data as { provider?: string }).provider ?? 'tencent',
  };
}

export async function searchCNStocks(query: string): Promise<SymbolInfo[]> {
  const q = query.trim();
  if (!q) return [];
  const res = await fetch(`/api/cn/search?q=${encodeURIComponent(q)}`, {
    credentials: 'same-origin',
  });
  if (!res.ok) return [];
  const data = (await res.json().catch(() => ({}))) as { items?: SymbolInfo[] };
  const list = Array.isArray(data.items) ? data.items : [];
  for (const item of list) {
    registerDynamicSymbolInfo(item);
  }
  return list;
}

export function subscribeCNStockPolling(
  symbol: string,
  timeframe: Timeframe,
  lastKnownCandle: Candle,
  refreshSeconds: number,
  callbacks: {
    onCandle: (candle: Candle) => void;
    onTicker?: (ticker: TickerData) => void;
  }
): () => void {
  if (refreshSeconds <= 0) return () => {};
  let cancelled = false;
  let lastCandle = { ...lastKnownCandle };

  const poll = async () => {
    if (cancelled) return;
    try {
      const res = await fetchCNStockKlines(symbol, timeframe);
      if (cancelled) return;
      const latest = res.candles[res.candles.length - 1];
      if (latest && latest.time >= lastCandle.time) {
        lastCandle = latest;
        callbacks.onCandle(latest);
      }
      if (res.ticker) {
        callbacks.onTicker?.(res.ticker);
      }
    } catch {
      // silent retry
    }
  };

  const intervalMs = Math.max(5, refreshSeconds) * 1000;
  const timer = window.setInterval(poll, intervalMs);
  return () => {
    cancelled = true;
    window.clearInterval(timer);
  };
}
