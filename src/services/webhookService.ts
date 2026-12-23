import { MarketType } from '../types/market';
import { WebhookFormat } from '../types/settings';

export interface WebhookSignalPayload {
  type: 'ai_news' | 'jev_news' | 'price_alert';
  symbol: string;
  market: MarketType;
  sentiment: 'bullish' | 'bearish' | 'neutral';
  impactScore?: number;
  novelty?: string;
  title: string;
  summary?: string;
  reason?: string;
  source?: string;
  tier?: string;
  model?: string;
  url?: string;
  price?: number;
  targetPrice?: number;
  direction?: 'above' | 'below';
}

export interface WebhookSendResult {
  ok: true;
  format: string;
  ms: number;
}

export const WEBHOOK_FORMAT_LABELS: Record<WebhookFormat, string> = {
  auto: '智能自动识别 URL',
  serverchan: 'Server酱 (微信 / 方糖)',
  feishu: '飞书 / Lark 卡片',
  dingtalk: '钉钉机器人',
  wecom: '企业微信机器人',
  discord: 'Discord Embed',
  telegram: 'Telegram Bot',
  bark: 'Bark (iOS 推送)',
  generic: '通用 JSON (n8n / 自建)',
};

export async function sendWebhookSignal(
  signal: WebhookSignalPayload,
  options?: { format?: WebhookFormat; webhookUrl?: string; channel?: string; dedupeKey?: string }
): Promise<WebhookSendResult> {
  const res = await fetch('/api/webhook/send', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      signal,
      format: options?.format ?? 'auto',
      webhookUrl: options?.webhookUrl ?? '',
      channel: options?.channel,
      dedupeKey: options?.dedupeKey ?? '',
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `Webhook 推送失败 (HTTP ${res.status})`);
  }
  return data as WebhookSendResult;
}

export async function testWebhookConnection(options?: {
  format?: WebhookFormat;
  webhookUrl?: string;
  channel?: string;
}): Promise<WebhookSendResult> {
  const res = await fetch('/api/webhook/test', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      format: options?.format ?? 'auto',
      webhookUrl: options?.webhookUrl ?? '',
      channel: options?.channel,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `Webhook 测试失败 (HTTP ${res.status})`);
  }
  return data as WebhookSendResult;
}
