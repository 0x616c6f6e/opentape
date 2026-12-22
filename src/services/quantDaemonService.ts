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

export interface QuantDaemonStateResponse {
  daemon: DaemonRuntimeStats;
  tasks: ServerStrategyTask[];
  events: ServerSignalEvent[];
  paperAccount?: PaperAccountState;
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
