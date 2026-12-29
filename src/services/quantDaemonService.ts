import { MarketType, PriceAlert, Timeframe } from '../types/market';
import { PaperAccountState, StrategyConfig } from './quantEngine';

export interface ServerStrategyTask {
  id: string;
  name: string;
  symbol: string;
  market: MarketType;
  timeframe: Timeframe;
  enabled: boolean;
  intervalSeconds: number;
  pushWebhook: boolean;
  autoPaper: boolean;
  autoExchange?: boolean;
  exchangeNotionalUsd?: number;
  exchangeLeverage?: number;
  exchangeMarginMode?: 'isolated' | 'cross';
  requireAiConfirm: boolean;
  strategy: StrategyConfig;
  createdAt: number;
  lastCheckedAt?: number;
  lastPrice?: number;
  lastSignal?: 'buy' | 'sell' | 'hold';
  lastReason?: string;
  lastProvider?: string;
  lastTriggeredBarKey?: string;
  lastTriggeredAt?: number;
  lastError?: string | null;
}

export interface ServerSignalEvent {
  id: string;
  timestamp: number;
  taskId: string;
  symbol: string;
  market: MarketType;
  timeframe: string;
  signal: 'buy' | 'sell' | 'hold';
  price: number;
  reason: string;
  paperAction?: string;
  webhookStatus?: string;
}

export interface DaemonRuntimeStats {
  running: boolean;
  startedAt: number;
  lastTickAt: number;
  tickCount: number;
  lastError: string | null;
}

export interface PortfolioRiskGuardStatus {
  allowed: boolean;
  sizeMultiplier: number;
  status: 'ok' | 'off' | 'daily_halted' | 'max_positions' | 'cooldown_paused' | 'cooldown_half';
  reason: string;
  dailyPnlPct: number;
  consecutiveLosses: number;
  openCount: number;
}

export interface QuantDaemonStateResponse {
  daemon: DaemonRuntimeStats;
  tasks: ServerStrategyTask[];
  events: ServerSignalEvent[];
  paperAccount?: PaperAccountState;
  riskGuard?: PortfolioRiskGuardStatus;
  priceAlerts?: PriceAlert[];
  serverNewsLastAt?: number;
}

export interface QuantRunNowResponse extends QuantDaemonStateResponse {
  results: Array<{
    taskId: string;
    symbol: string;
    ok: boolean;
    signal?: 'buy' | 'sell' | 'hold';
    price?: number;
    reason?: string;
    paperAction?: string;
    webhookStatus?: string;
    error?: string;
  }>;
}

export async function fetchQuantDaemonState(): Promise<QuantDaemonStateResponse> {
  const res = await fetch('/api/quant/daemon', { credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `加载后台引擎状态失败 (HTTP ${res.status})`);
  }
  return data as QuantDaemonStateResponse;
}

export async function saveServerStrategyTasks(
  tasks: ServerStrategyTask[]
): Promise<QuantDaemonStateResponse> {
  const res = await fetch('/api/quant/tasks', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tasks }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `保存后台策略失败 (HTTP ${res.status})`);
  }
  return data as QuantDaemonStateResponse;
}

export async function runServerTasksNow(taskId = ''): Promise<QuantRunNowResponse> {
  const res = await fetch('/api/quant/tasks/run-now', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taskId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `执行巡检失败 (HTTP ${res.status})`);
  }
  return data as QuantRunNowResponse;
}

export async function clearServerSignalEvents(): Promise<void> {
  const res = await fetch('/api/quant/events', {
    method: 'DELETE',
    credentials: 'same-origin',
  });
  if (!res.ok) {
    throw new Error(`清除后台日志失败 (HTTP ${res.status})`);
  }
}

export type CryptoAlphaTag =
  | 'short_squeeze'
  | 'momentum_breakout'
  | 'crowded_long'
  | 'oversold_flush'
  | 'neutral';

export interface CryptoScannerItem {
  symbol: string;
  markPrice: number;
  indexPrice?: number;
  basisPct?: number;
  lastPrice: number;
  change24hPct: number;
  fundingRate: number;
  fundingPct: number;
  fundingAnnualizedPct: number;
  nextFundingTime: number;
  openInterestUsd: number;
  volume24hUsd: number;
  oiToVol: number;
  tag: CryptoAlphaTag;
  tagLabel: string;
  alphaScore: number;
  rationale: string;
  provider?: string;
}

export interface CryptoScannerResponse {
  provider: string;
  scannedAt: number;
  totalTracked: number;
  items: CryptoScannerItem[];
}

export async function fetchCryptoAlphaScanner(refresh = false): Promise<CryptoScannerResponse> {
  const res = await fetch(`/api/crypto/scanner${refresh ? '?refresh=1' : ''}`, {
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `扫描失败 (HTTP ${res.status})`);
  }
  return data as CryptoScannerResponse;
}

export interface QuantReviewResponse {
  report: string;
  model: string;
  provider: string;
  stats: {
    totalClosed: number;
    winRatePct: number;
    profitFactor: number;
    netPnl: number;
    avgWinPct: number;
    avgLossPct: number;
  };
}

export async function requestAITradeReview(params: {
  source: 'paper' | 'backtest' | 'exchange';
  symbol?: string;
  timeframe?: string;
  trades?: Array<{
    symbol?: string;
    side: string;
    entryPrice: number;
    exitPrice: number;
    pnl: number;
    pnlPct: number;
    exitReason?: string;
    reason?: string;
  }>;
}): Promise<QuantReviewResponse> {
  const res = await fetch('/api/quant/review', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `AI 复盘失败 (HTTP ${res.status})`);
  }
  return data as QuantReviewResponse;
}

export interface CryptoMacroOverview {
  fearGreed: {
    value: number;
    classification: string;
    zhLabel: string;
    prevValue: number;
  } | null;
  regime: {
    btcChange24h: number;
    altMedianChange24h: number;
    btcOiSharePct: number;
    avgFundingPct: number;
    label: string;
    hint: string;
  };
  updatedAt: number;
}

export async function fetchCryptoMacroOverview(): Promise<CryptoMacroOverview> {
  const res = await fetch('/api/crypto/macro', { credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `宏观指标获取失败 (HTTP ${res.status})`);
  }
  return data as CryptoMacroOverview;
}

export interface ExchangeAccountSnapshot {
  exchangeId: string;
  testnet: boolean;
  totalEquity: number;
  availableUsd: number;
  unrealizedPnl: number;
  positions: Array<{
    symbol: string;
    side: 'long' | 'short';
    qty: number;
    entryPrice: number;
    markPrice: number;
    liquidationPrice?: number;
    unrealizedPnl: number;
    leverage: number;
    stopLoss?: number;
    takeProfit?: number;
  }>;
  recentFills: Array<{
    symbol: string;
    side: 'long' | 'short';
    entryPrice: number;
    exitPrice: number;
    qty: number;
    pnl: number;
    pnlPct: number;
    timestamp: number;
    reason: string;
  }>;
  syncedAt: number;
}

export async function fetchExchangeAccount(): Promise<ExchangeAccountSnapshot> {
  const res = await fetch('/api/exchange/account', { credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `同步交易所账户失败 (HTTP ${res.status})`);
  }
  return data as ExchangeAccountSnapshot;
}

export async function placeExchangeOrder(params: {
  symbol: string;
  side: 'long' | 'short';
  notionalUsd: number;
  referencePrice: number;
  orderType?: 'market' | 'limit';
  limitPrice?: number;
  leverage?: number;
  marginMode?: 'isolated' | 'cross';
  stopLoss?: number;
  takeProfit?: number;
  confirmed: boolean;
}): Promise<{
  ok: true;
  exchangeId: string;
  testnet: boolean;
  orderId: string;
  symbol: string;
  side: string;
  orderType?: string;
  leverage?: number;
  marginMode?: string;
  qty: string;
  notionalUsd: number;
  warning?: string;
}> {
  const res = await fetch('/api/exchange/order', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `交易所下单失败 (HTTP ${res.status})`);
  }
  return data;
}

export async function closeExchangePositionOrder(params: {
  symbol: string;
  side: 'long' | 'short';
  qty: number;
}): Promise<{ ok: true; exchangeId: string; orderId: string; symbol: string }> {
  const res = await fetch('/api/exchange/close', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `合约平仓失败 (HTTP ${res.status})`);
  }
  return data;
}

export interface MemeTokenItem {
  chainId: string;
  dexId: string;
  pairAddress: string;
  tokenAddress: string;
  symbol: string;
  name: string;
  priceUsd: number;
  liquidityUsd: number;
  fdv: number;
  marketCap: number;
  liqToFdvPct: number;
  volM5: number;
  volH1: number;
  volH24: number;
  volToLiq1h: number;
  chgM5: number;
  chgH1: number;
  chgH24: number;
  buysM5: number;
  sellsM5: number;
  buysH1: number;
  sellsH1: number;
  buySellRatio1h: number;
  ageHours: number | null;
  socialCount: number;
  dexUrl: string;
  gmgnUrl: string;
  goldenScore: number;
  tag: string;
  tagLabel: string;
  rationale: string;
}

export interface MemeSecurityAudit {
  safeLevel: 'safe' | 'warn' | 'danger';
  isHoneypot: boolean;
  buyTaxPct: number;
  sellTaxPct: number;
  mintable: boolean;
  freezable: boolean;
  lpLockedPct: number | null;
  top10Pct: number | null;
  openSource: boolean | null;
  risks: string[];
  sources: string[];
  summary: string;
}

export interface MemeRadarResponse {
  scannedAt: number;
  totalFound: number;
  items: MemeTokenItem[];
}

export interface MemeInspectResponse {
  token: MemeTokenItem;
  security: MemeSecurityAudit;
}

export async function fetchMemeRadar(chain = 'all', refresh = false): Promise<MemeRadarResponse> {
  const res = await fetch(
    `/api/meme/radar?chain=${encodeURIComponent(chain)}${refresh ? '&refresh=1' : ''}`,
    { credentials: 'same-origin' }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `金狗雷达拉取失败 (HTTP ${res.status})`);
  }
  return data as MemeRadarResponse;
}

export async function inspectMemeToken(query: string): Promise<MemeInspectResponse> {
  const res = await fetch(`/api/meme/inspect?q=${encodeURIComponent(query)}`, {
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `合约查盘失败 (HTTP ${res.status})`);
  }
  return data as MemeInspectResponse;
}

export async function requestMemeAIAudit(
  token: MemeTokenItem,
  security: MemeSecurityAudit
): Promise<{ report: string; model: string; provider: string }> {
  const res = await fetch('/api/meme/ai-audit', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, security }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `AI 金狗研判失败 (HTTP ${res.status})`);
  }
  return data;
}
