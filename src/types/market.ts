export type MarketType = 'us' | 'cn' | 'crypto';

export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d' | '1w';

export interface TimeframeOption {
  value: Timeframe;
  label: string;
  seconds: number;
}

export const TIMEFRAMES: TimeframeOption[] = [
  { value: '1m', label: '1m', seconds: 60 },
  { value: '5m', label: '5m', seconds: 300 },
  { value: '15m', label: '15m', seconds: 900 },
  { value: '1h', label: '1H', seconds: 3600 },
  { value: '4h', label: '4H', seconds: 14400 },
  { value: '1d', label: '1D', seconds: 86400 },
  { value: '1w', label: '1W', seconds: 604800 },
];

export type ChartType = 'candlestick' | 'hollow' | 'line' | 'area';
export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'error';
export type DrawingTool = 'crosshair' | 'trendline' | 'hline' | 'measure';
export type PriceScaleMode = 'normal' | 'log' | 'percent';
export type ThemeMode = 'dark' | 'light';

export interface Candle {
  time: number; // Unix timestamp in seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface SymbolInfo {
  symbol: string;
  market: MarketType;
  displayCode: string;
  quoteAsset: string;
  name: string;
  exchange: string;
  pricePrecision: number;
  /** Optional EastMoney secid prefix: 105=NASDAQ, 106=NYSE, 107=AMEX/ETF */
  emMarket?: '105' | '106' | '107';
}

export interface TickerData {
  symbol: string;
  price: number;
  change24h: number;
  changePercent24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  quoteVolume24h: number;
}

export interface IndicatorConfig {
  ma7: boolean;
  ma25: boolean;
  ma99: boolean;
  ema20: boolean;
  boll: boolean;
  volume: boolean;
}

export interface DrawingPoint {
  time: number;
  price: number;
}

export type DrawingItem =
  | {
      id: string;
      type: 'hline';
      price: number;
      color: string;
    }
  | {
      id: string;
      type: 'trendline';
      p1: DrawingPoint;
      p2: DrawingPoint;
      color: string;
    }
  | {
      id: string;
      type: 'measure';
      p1: DrawingPoint;
      p2: DrawingPoint;
    };

export interface PriceAlert {
  id: string;
  symbol: string;
  market: MarketType;
  price: number;
  direction: 'above' | 'below';
  triggered: boolean;
  createdAt: number;
}

export const DEFAULT_US_SYMBOLS: SymbolInfo[] = [
  { symbol: 'NVDA', market: 'us', displayCode: 'NVDA', quoteAsset: 'USD', name: '英伟达 NVIDIA', exchange: 'NASDAQ', pricePrecision: 2, emMarket: '105' },
  { symbol: 'AAPL', market: 'us', displayCode: 'AAPL', quoteAsset: 'USD', name: '苹果 Apple', exchange: 'NASDAQ', pricePrecision: 2, emMarket: '105' },
  { symbol: 'MSFT', market: 'us', displayCode: 'MSFT', quoteAsset: 'USD', name: '微软 Microsoft', exchange: 'NASDAQ', pricePrecision: 2, emMarket: '105' },
  { symbol: 'TSLA', market: 'us', displayCode: 'TSLA', quoteAsset: 'USD', name: '特斯拉 Tesla', exchange: 'NASDAQ', pricePrecision: 2, emMarket: '105' },
  { symbol: 'AMZN', market: 'us', displayCode: 'AMZN', quoteAsset: 'USD', name: '亚马逊 Amazon', exchange: 'NASDAQ', pricePrecision: 2, emMarket: '105' },
  { symbol: 'GOOGL', market: 'us', displayCode: 'GOOGL', quoteAsset: 'USD', name: '谷歌 Alphabet', exchange: 'NASDAQ', pricePrecision: 2, emMarket: '105' },
  { symbol: 'META', market: 'us', displayCode: 'META', quoteAsset: 'USD', name: 'Meta Platforms', exchange: 'NASDAQ', pricePrecision: 2, emMarket: '105' },
  { symbol: 'AMD', market: 'us', displayCode: 'AMD', quoteAsset: 'USD', name: 'AMD', exchange: 'NASDAQ', pricePrecision: 2, emMarket: '105' },
  { symbol: 'SPY', market: 'us', displayCode: 'SPY', quoteAsset: 'USD', name: '标普500 ETF', exchange: 'NYSE Arca', pricePrecision: 2, emMarket: '107' },
  { symbol: 'QQQ', market: 'us', displayCode: 'QQQ', quoteAsset: 'USD', name: '纳指100 ETF', exchange: 'NASDAQ', pricePrecision: 2, emMarket: '105' },
  { symbol: 'BABA', market: 'us', displayCode: 'BABA', quoteAsset: 'USD', name: '阿里巴巴 Alibaba', exchange: 'NYSE', pricePrecision: 2, emMarket: '106' },
  { symbol: 'COIN', market: 'us', displayCode: 'COIN', quoteAsset: 'USD', name: 'Coinbase', exchange: 'NASDAQ', pricePrecision: 2, emMarket: '105' },
];

export const DEFAULT_CRYPTO_SYMBOLS: SymbolInfo[] = [
  { symbol: 'BTCUSDT', market: 'crypto', displayCode: 'BTC/USDT', quoteAsset: 'USDT', name: 'Bitcoin', exchange: 'Binance', pricePrecision: 2 },
  { symbol: 'ETHUSDT', market: 'crypto', displayCode: 'ETH/USDT', quoteAsset: 'USDT', name: 'Ethereum', exchange: 'Binance', pricePrecision: 2 },
  { symbol: 'SOLUSDT', market: 'crypto', displayCode: 'SOL/USDT', quoteAsset: 'USDT', name: 'Solana', exchange: 'Binance', pricePrecision: 2 },
  { symbol: 'BNBUSDT', market: 'crypto', displayCode: 'BNB/USDT', quoteAsset: 'USDT', name: 'BNB', exchange: 'Binance', pricePrecision: 2 },
  { symbol: 'XRPUSDT', market: 'crypto', displayCode: 'XRP/USDT', quoteAsset: 'USDT', name: 'XRP', exchange: 'Binance', pricePrecision: 4 },
  { symbol: 'DOGEUSDT', market: 'crypto', displayCode: 'DOGE/USDT', quoteAsset: 'USDT', name: 'Dogecoin', exchange: 'Binance', pricePrecision: 5 },
  { symbol: 'ADAUSDT', market: 'crypto', displayCode: 'ADA/USDT', quoteAsset: 'USDT', name: 'Cardano', exchange: 'Binance', pricePrecision: 4 },
  { symbol: 'AVAXUSDT', market: 'crypto', displayCode: 'AVAX/USDT', quoteAsset: 'USDT', name: 'Avalanche', exchange: 'Binance', pricePrecision: 2 },
  { symbol: 'LINKUSDT', market: 'crypto', displayCode: 'LINK/USDT', quoteAsset: 'USDT', name: 'Chainlink', exchange: 'Binance', pricePrecision: 3 },
  { symbol: 'SUIUSDT', market: 'crypto', displayCode: 'SUI/USDT', quoteAsset: 'USDT', name: 'Sui', exchange: 'Binance', pricePrecision: 4 },
];

export const TOKENIZED_US_SYMBOLS: SymbolInfo[] = [
  { symbol: 'NVDAXUSDT', market: 'crypto', displayCode: 'NVDAX/USDT', quoteAsset: 'USDT', name: '英伟达 美股代币 (xStocks)', exchange: 'Gate xStocks', pricePrecision: 2 },
  { symbol: 'TSLAXUSDT', market: 'crypto', displayCode: 'TSLAX/USDT', quoteAsset: 'USDT', name: '特斯拉 美股代币 (xStocks)', exchange: 'Gate xStocks', pricePrecision: 2 },
  { symbol: 'AAPLXUSDT', market: 'crypto', displayCode: 'AAPLX/USDT', quoteAsset: 'USDT', name: '苹果 美股代币 (xStocks)', exchange: 'Gate xStocks', pricePrecision: 2 },
  { symbol: 'MSFTONUSDT', market: 'crypto', displayCode: 'MSFTON/USDT', quoteAsset: 'USDT', name: '微软 美股代币 (Ondo)', exchange: 'Gate Ondo', pricePrecision: 2 },
  { symbol: 'GOOGLXUSDT', market: 'crypto', displayCode: 'GOOGLX/USDT', quoteAsset: 'USDT', name: '谷歌 美股代币 (xStocks)', exchange: 'Gate xStocks', pricePrecision: 2 },
  { symbol: 'AMZNXUSDT', market: 'crypto', displayCode: 'AMZNX/USDT', quoteAsset: 'USDT', name: '亚马逊 美股代币 (xStocks)', exchange: 'Gate xStocks', pricePrecision: 2 },
  { symbol: 'METAXUSDT', market: 'crypto', displayCode: 'METAX/USDT', quoteAsset: 'USDT', name: 'Meta 美股代币 (xStocks)', exchange: 'Gate xStocks', pricePrecision: 2 },
  { symbol: 'MSTRXUSDT', market: 'crypto', displayCode: 'MSTRX/USDT', quoteAsset: 'USDT', name: 'Strategy (MSTR) 美股代币', exchange: 'Gate xStocks', pricePrecision: 2 },
  { symbol: 'COINXUSDT', market: 'crypto', displayCode: 'COINX/USDT', quoteAsset: 'USDT', name: 'Coinbase 美股代币 (xStocks)', exchange: 'Gate xStocks', pricePrecision: 2 },
  { symbol: 'SPYXUSDT', market: 'crypto', displayCode: 'SPYX/USDT', quoteAsset: 'USDT', name: '标普500 ETF 代币 (xStocks)', exchange: 'Gate xStocks', pricePrecision: 2 },
  { symbol: 'QQQXUSDT', market: 'crypto', displayCode: 'QQQX/USDT', quoteAsset: 'USDT', name: '纳指100 ETF 代币 (xStocks)', exchange: 'Gate xStocks', pricePrecision: 2 },
  { symbol: 'HOODXUSDT', market: 'crypto', displayCode: 'HOODX/USDT', quoteAsset: 'USDT', name: 'Robinhood 美股代币 (xStocks)', exchange: 'Gate xStocks', pricePrecision: 2 },
  { symbol: 'PLTRONUSDT', market: 'crypto', displayCode: 'PLTRON/USDT', quoteAsset: 'USDT', name: 'Palantir 美股代币 (Ondo)', exchange: 'Gate Ondo', pricePrecision: 2 },
  { symbol: 'AMDONUSDT', market: 'crypto', displayCode: 'AMDON/USDT', quoteAsset: 'USDT', name: 'AMD 美股代币 (Ondo)', exchange: 'Gate Ondo', pricePrecision: 2 },
  { symbol: 'CRCLXUSDT', market: 'crypto', displayCode: 'CRCLX/USDT', quoteAsset: 'USDT', name: 'Circle 美股代币 (xStocks)', exchange: 'Gate xStocks', pricePrecision: 2 },
  { symbol: 'BABAONUSDT', market: 'crypto', displayCode: 'BABAON/USDT', quoteAsset: 'USDT', name: '阿里巴巴 美股代币 (Ondo)', exchange: 'Gate Ondo', pricePrecision: 2 },
];

export const DEFAULT_CN_SYMBOLS: SymbolInfo[] = [
  { symbol: 'SH000001', market: 'cn', displayCode: '000001', quoteAsset: 'CNY', name: '上证指数', exchange: '上交所', pricePrecision: 2 },
  { symbol: 'SZ399001', market: 'cn', displayCode: '399001', quoteAsset: 'CNY', name: '深证成指', exchange: '深交所', pricePrecision: 2 },
  { symbol: 'SH600519', market: 'cn', displayCode: '600519', quoteAsset: 'CNY', name: '贵州茅台', exchange: '上交所', pricePrecision: 2 },
  { symbol: 'SZ300750', market: 'cn', displayCode: '300750', quoteAsset: 'CNY', name: '宁德时代', exchange: '深交所', pricePrecision: 2 },
  { symbol: 'SZ002594', market: 'cn', displayCode: '002594', quoteAsset: 'CNY', name: '比亚迪', exchange: '深交所', pricePrecision: 2 },
  { symbol: 'SH688981', market: 'cn', displayCode: '688981', quoteAsset: 'CNY', name: '中芯国际', exchange: '科创板', pricePrecision: 2 },
  { symbol: 'SH601318', market: 'cn', displayCode: '601318', quoteAsset: 'CNY', name: '中国平安', exchange: '上交所', pricePrecision: 2 },
  { symbol: 'SH600036', market: 'cn', displayCode: '600036', quoteAsset: 'CNY', name: '招商银行', exchange: '上交所', pricePrecision: 2 },
  { symbol: 'SZ000858', market: 'cn', displayCode: '000858', quoteAsset: 'CNY', name: '五粮液', exchange: '深交所', pricePrecision: 2 },
  { symbol: 'SH601138', market: 'cn', displayCode: '601138', quoteAsset: 'CNY', name: '工业富联', exchange: '上交所', pricePrecision: 2 },
];

const DYNAMIC_SYMBOL_REGISTRY = new Map<string, SymbolInfo>();

export function registerDynamicSymbolInfo(info: SymbolInfo): void {
  DYNAMIC_SYMBOL_REGISTRY.set(`${info.market}:${info.symbol.toUpperCase()}`, info);
}

export function normalizeCNCode(raw: string): string {
  const clean = raw.trim().toUpperCase().replace(/\.(SH|SZ|BJ|SS)$/i, '');
  if (/^(SH|SZ|BJ)\d{6}$/.test(clean)) return clean;
  const digits = clean.replace(/[^0-9]/g, '');
  if (digits.length === 6) {
    if (/^(6|5|9)/.test(digits)) return `SH${digits}`;
    if (/^(4|8|92)/.test(digits)) return `BJ${digits}`;
    return `SZ${digits}`;
  }
  return clean;
}

export function getDefaultSymbols(market: MarketType): SymbolInfo[] {
  if (market === 'cn') return DEFAULT_CN_SYMBOLS;
  return market === 'us' ? DEFAULT_US_SYMBOLS : DEFAULT_CRYPTO_SYMBOLS;
}

export function getTimeframeSeconds(tf: Timeframe): number {
  return TIMEFRAMES.find((t) => t.value === tf)?.seconds ?? 900;
}

export function getSymbolInfo(symbol: string, market?: MarketType): SymbolInfo {
  const upper = symbol.toUpperCase();
  if (market) {
    const dyn = DYNAMIC_SYMBOL_REGISTRY.get(`${market}:${upper}`);
    if (dyn) return dyn;
  }
  const foundUs = DEFAULT_US_SYMBOLS.find((s) => s.symbol === upper);
  if (foundUs && (!market || market === 'us')) return foundUs;
  const foundCn = DEFAULT_CN_SYMBOLS.find((s) => s.symbol === upper);
  if (foundCn && (!market || market === 'cn')) return foundCn;
  const foundCrypto = DEFAULT_CRYPTO_SYMBOLS.find((s) => s.symbol === upper);
  if (foundCrypto && (!market || market === 'crypto')) return foundCrypto;
  const foundTokenized = TOKENIZED_US_SYMBOLS.find((s) => s.symbol === upper);
  if (foundTokenized && (!market || market === 'crypto')) return foundTokenized;

  const inferredMarket: MarketType =
    market ??
    (upper.endsWith('USDT')
      ? 'crypto'
      : /^(SH|SZ|BJ)?\d{6}$/.test(upper)
      ? 'cn'
      : 'us');

  if (inferredMarket === 'cn') {
    const norm = normalizeCNCode(upper);
    const cached = DYNAMIC_SYMBOL_REGISTRY.get(`cn:${norm}`);
    if (cached) return cached;
    const digits = norm.replace(/^(SH|SZ|BJ)/, '');
    const exchange = norm.startsWith('SH')
      ? digits.startsWith('688')
        ? '科创板'
        : '上交所'
      : norm.startsWith('BJ')
      ? '北交所'
      : '深交所';
    return {
      symbol: norm,
      market: 'cn',
      displayCode: digits || norm,
      quoteAsset: 'CNY',
      name: `A股 ${digits || norm}`,
      exchange,
      pricePrecision: 2,
    };
  }

  if (inferredMarket === 'crypto') {
    const base = upper.replace(/USDT$/, '');
    const looksTokenized = /(X|ON|G)$/.test(base) && base.length >= 4;
    return {
      symbol: upper,
      market: 'crypto',
      displayCode: `${base}/USDT`,
      quoteAsset: 'USDT',
      name: looksTokenized ? `${base} 美股代币` : `${base} Spot`,
      exchange: looksTokenized ? 'Gate xStocks' : 'Crypto Spot',
      pricePrecision: looksTokenized ? 2 : 4,
    };
  }
  return {
    symbol: upper,
    market: 'us',
    displayCode: upper,
    quoteAsset: 'USD',
    name: `${upper} 美股`,
    exchange: 'US Stock',
    pricePrecision: 2,
  };
}

export function formatPrice(price: number, precision: number): string {
  if (!Number.isFinite(price)) return '--';
  return price.toLocaleString('en-US', {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
}

export function formatVolume(vol: number): string {
  if (!Number.isFinite(vol)) return '--';
  if (vol >= 1_000_000_000) return `${(vol / 1_000_000_000).toFixed(2)}B`;
  if (vol >= 1_000_000) return `${(vol / 1_000_000).toFixed(2)}M`;
  if (vol >= 1_000) return `${(vol / 1_000).toFixed(2)}K`;
  return vol.toFixed(2);
}
