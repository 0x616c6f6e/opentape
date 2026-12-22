export type MarketType = 'us' | 'crypto';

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

export function getDefaultSymbols(market: MarketType): SymbolInfo[] {
  return market === 'us' ? DEFAULT_US_SYMBOLS : DEFAULT_CRYPTO_SYMBOLS;
}

export function getTimeframeSeconds(tf: Timeframe): number {
  return TIMEFRAMES.find((t) => t.value === tf)?.seconds ?? 900;
}

export function getSymbolInfo(symbol: string, market?: MarketType): SymbolInfo {
  const upper = symbol.toUpperCase();
  const foundUs = DEFAULT_US_SYMBOLS.find((s) => s.symbol === upper);
  if (foundUs && (!market || market === 'us')) return foundUs;
  const foundCrypto = DEFAULT_CRYPTO_SYMBOLS.find((s) => s.symbol === upper);
  if (foundCrypto && (!market || market === 'crypto')) return foundCrypto;
  const foundTokenized = TOKENIZED_US_SYMBOLS.find((s) => s.symbol === upper);
  if (foundTokenized && (!market || market === 'crypto')) return foundTokenized;

  const inferredMarket: MarketType = market ?? (upper.endsWith('USDT') ? 'crypto' : 'us');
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
