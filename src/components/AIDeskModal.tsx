import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Send, Settings, Sparkles, X } from 'lucide-react';
import {
  Candle,
  getSymbolInfo,
  MarketType,
  TickerData,
  Timeframe,
} from '../types/market';
import { AI_PROVIDER_PRESETS, AppSettings } from '../types/settings';
import { NewsArticle } from '../services/newsMonitorService';
import { ServerKeyStatus } from '../services/authService';
import {
  AIChatMessage,
  buildMarketContextSnapshot,
  callAIChat,
  DESK_BRIEF_SYSTEM_PROMPT,
} from '../services/aiAnalysisService';

interface AIDeskModalProps {
  open: boolean;
  symbol: string;
  market: MarketType;
  timeframe: Timeframe;
  candles: Candle[];
  ticker?: TickerData;
  newsArticles: NewsArticle[];
  settings: AppSettings;
  serverKeys: ServerKeyStatus | null;
  onClose: () => void;
  onOpenAISettings: () => void;
}

interface DisplayTurn {
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  meta?: string;
}

export const AIDeskModal: React.FC<AIDeskModalProps> = ({
  open,
  symbol,
  market,
  timeframe,
  candles,
  ticker,
  newsArticles,
  settings,
  serverKeys,
  onClose,
  onOpenAISettings,
}) => {
  const [turns, setTurns] = useState<DisplayTurn[]>([]);
  const [history, setHistory] = useState<AIChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const bodyRef = useRef<HTMLDivElement>(null);

  const info = useMemo(() => getSymbolInfo(symbol, market), [symbol, market]);
  const preset = AI_PROVIDER_PRESETS[settings.aiProvider];

  const relatedNews = useMemo(
    () => newsArticles.filter((n) => n.symbol === symbol).slice(0, 8),
    [newsArticles, symbol]
  );

  const hasConfig = Boolean(
    (settings.aiBaseUrl.trim() || serverKeys?.aiBaseUrl) &&
      (settings.aiModel.trim() || serverKeys?.aiModel) &&
      (settings.aiApiKey.trim() || serverKeys?.ai || settings.aiProvider === 'custom')
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [turns, loading]);

  // Reset conversation when symbol or timeframe changes
  useEffect(() => {
    setTurns([]);
    setHistory([]);
    setError(null);
  }, [symbol, market, timeframe]);

  const runInitialBrief = async () => {
    if (!hasConfig) {
      onOpenAISettings();
      return;
    }
    setLoading(true);
    setError(null);

    const snapshot = buildMarketContextSnapshot({
      symbol,
      market,
      timeframe,
      candles,
      ticker,
      relatedNews,
    });

    const messages: AIChatMessage[] = [
      { role: 'system', content: DESK_BRIEF_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `请基于以下真实实时数据，为我生成 ${info.displayCode} (${timeframe.toUpperCase()}) 的《交易台盘面与事件简报》：\n\n${snapshot}`,
      },
    ];

    try {
      const resp = await callAIChat(messages, settings, 0.25);
      const nextHistory: AIChatMessage[] = [
        ...messages,
        { role: 'assistant', content: resp.content },
      ];
      setHistory(nextHistory);
      setTurns([
        {
          role: 'assistant',
          content: resp.content,
          reasoning: resp.reasoning,
          meta: `${resp.model} · ${(resp.ms / 1000).toFixed(1)}s`,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI 分析失败');
    } finally {
      setLoading(false);
    }
  };

  const handleAskFollowUp = async () => {
    const q = question.trim();
    if (!q || loading) return;
    if (!hasConfig) {
      onOpenAISettings();
      return;
    }

    setQuestion('');
    setLoading(true);
    setError(null);

    let baseHistory = history;
    if (baseHistory.length === 0) {
      const snapshot = buildMarketContextSnapshot({
        symbol,
        market,
        timeframe,
        candles,
        ticker,
        relatedNews,
      });
      baseHistory = [
        { role: 'system', content: DESK_BRIEF_SYSTEM_PROMPT },
        { role: 'user', content: `以下为当前标的实时数据快照：\n\n${snapshot}` },
      ];
    }

    const nextMessages: AIChatMessage[] = [...baseHistory, { role: 'user', content: q }];
    setTurns((prev) => [...prev, { role: 'user', content: q }]);

    try {
      const resp = await callAIChat(nextMessages, settings, 0.3);
      setHistory([...nextMessages, { role: 'assistant', content: resp.content }]);
      setTurns((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: resp.content,
          reasoning: resp.reasoning,
          meta: `${resp.model} · ${(resp.ms / 1000).toFixed(1)}s`,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI 回复失败');
    } finally {
      setLoading(false);
    }
  };

  if (!open) return null;

  return (
    <div className="tv-modal-backdrop" onMouseDown={onClose}>
      <div className="tv-ai-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="tv-settings-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={16} style={{ color: 'var(--accent)' }} />
            <span className="tv-settings-title">
              AI 交易台盘面诊断 · {info.displayCode} ({timeframe.toUpperCase()})
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              className="tv-btn"
              style={{ fontSize: 12 }}
              onClick={onOpenAISettings}
              title="切换 DeepSeek / Gemini / GPT 或修改 Key"
            >
              <Settings size={13} />
              <span>
                {preset.name} · {settings.aiModel}
              </span>
            </button>
            <button className="tv-btn tv-btn-icon" onClick={onClose} title="关闭 (Esc)">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Context strip */}
        <div className="tv-ai-contextbar tabular-nums">
          <span>已注入真实上下文：{candles.length} 根 K 线 · MA/EMA/BOLL 指标 · {relatedNews.length} 条目标新闻</span>
          <button
            className="tv-btn active"
            style={{ height: 26, fontSize: 12 }}
            disabled={loading}
            onClick={runInitialBrief}
          >
            <RefreshCw size={12} className={loading ? 'tv-spin' : ''} />
            <span>{turns.length > 0 ? '重新诊断' : '一键生成盘面简报'}</span>
          </button>
        </div>

        {/* Content body */}
        <div className="tv-ai-body" ref={bodyRef}>
          {!hasConfig && (
            <div className="tv-ai-empty">
              <Sparkles size={26} style={{ color: 'var(--accent)' }} />
              <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-bright)' }}>
                尚未配置 AI 模型 API Key
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', maxWidth: 420, lineHeight: 1.55 }}>
                已为你预留 <b>DeepSeek</b>、<b>Google Gemini</b>、<b>OpenAI GPT</b> 及 <b>本地 Ollama</b> 一键预设。填入任意一家的 API Key 即可基于实时真实行情与新闻生成结构化盘面分析。
              </div>
              <button className="tv-btn tv-btn-primary" onClick={onOpenAISettings}>
                前往「设置 → AI 分析」配置 Key
              </button>
            </div>
          )}

          {hasConfig && turns.length === 0 && !loading && !error && (
            <div className="tv-ai-empty">
              <Sparkles size={26} style={{ color: 'var(--accent)' }} />
              <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-bright)' }}>
                准备就绪 · 点击上方「一键生成盘面简报」
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', maxWidth: 430, lineHeight: 1.55 }}>
                系统会把当前 {info.displayCode} 的真实 K 线、均线/布林带数值、量能变化及最近目标新闻打包喂给 {preset.name}（{settings.aiModel}），避免 AI 编造价格。
              </div>
              <button className="tv-btn tv-btn-primary" onClick={runInitialBrief}>
                <Sparkles size={14} />
                <span>立即分析 {info.displayCode}</span>
              </button>
            </div>
          )}

          {turns.map((turn, idx) => (
            <div key={idx} className={`tv-ai-turn ${turn.role}`}>
              {turn.role === 'user' ? (
                <div className="tv-ai-user-bubble">{turn.content}</div>
              ) : (
                <div className="tv-ai-assistant-card">
                  {turn.reasoning && (
                    <details className="tv-ai-reasoning">
                      <summary>查看深度推理过程（Reasoning）</summary>
                      <pre>{turn.reasoning}</pre>
                    </details>
                  )}
                  <div className="tv-ai-markdown">{turn.content}</div>
                  {turn.meta && <div className="tv-ai-meta">{turn.meta} · 仅供分析参考，不构成投资建议</div>}
                </div>
              )}
            </div>
          ))}

          {loading && (
            <div className="tv-ai-loading">
              <span className="tv-spinner" />
              <span>正在由 {preset.name} ({settings.aiModel}) 结合实时行情与新闻分析中...</span>
            </div>
          )}

          {error && (
            <div className="tv-probe-box error" style={{ marginTop: 8 }}>
              {error}
            </div>
          )}
        </div>

        {/* Follow-up Input */}
        <div className="tv-ai-footer">
          <input
            className="tv-input"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAskFollowUp()}
            placeholder={`结合 ${info.displayCode} 实时数据继续追问（如：当前缩量回调到 MA25 附近有哪些风险？）...`}
            disabled={loading}
          />
          <button
            className="tv-btn tv-btn-primary"
            disabled={loading || !question.trim()}
            onClick={handleAskFollowUp}
          >
            <Send size={13} />
            <span>发送</span>
          </button>
        </div>
      </div>
    </div>
  );
};
