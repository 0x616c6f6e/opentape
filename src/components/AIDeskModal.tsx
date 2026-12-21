import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Languages, RefreshCw, Send, Settings, Sparkles, X } from 'lucide-react';
import {
  Candle,
  getSymbolInfo,
  MarketType,
  TickerData,
  Timeframe,
} from '../types/market';
import {
  AI_TIERS,
  AITier,
  AppSettings,
  isAIModuleConfigured,
  resolveAIModuleEndpoint,
} from '../types/settings';
import { NewsArticle } from '../services/newsMonitorService';
import { UserVaultSecretStatus } from '../services/authService';
import {
  AIChatMessage,
  buildMarketContextSnapshot,
  getDeskBriefSystemPrompt,
  runTieredDeskChat,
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
  secretStatus: UserVaultSecretStatus;
  onClose: () => void;
  onOpenAISettings: () => void;
}

interface DisplayTurn {
  role: 'user' | 'assistant';
  content: string;
  englishContent?: string;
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
  secretStatus,
  onClose,
  onOpenAISettings,
}) => {
  const [selectedTier, setSelectedTier] = useState<AITier>(settings.aiDefaultDeskTier || 'L2');
  const [turns, setTurns] = useState<DisplayTurn[]>([]);
  const [history, setHistory] = useState<AIChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [stageText, setStageText] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const bodyRef = useRef<HTMLDivElement>(null);

  const info = useMemo(() => getSymbolInfo(symbol, market), [symbol, market]);
  const activeTierEp = resolveAIModuleEndpoint(settings, selectedTier);
  const translatorEp = resolveAIModuleEndpoint(settings, 'translator');
  const activeTierLabel = `${activeTierEp.providerShortName} · ${activeTierEp.model}`;
  const translatorLabel = `${translatorEp.providerShortName} · ${translatorEp.model}`;

  const relatedNews = useMemo(
    () => newsArticles.filter((n) => n.symbol === symbol).slice(0, 8),
    [newsArticles, symbol]
  );

  const hasConfig = isAIModuleConfigured(settings, secretStatus, selectedTier);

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
  }, [turns, loading, stageText]);

  useEffect(() => {
    setTurns([]);
    setHistory([]);
    setError(null);
  }, [symbol, market, timeframe]);

  const formatStage = (stage: 'reasoning' | 'translating', modelName: string, tier: AITier) => {
    if (stage === 'reasoning') {
      return settings.aiReasoningInEnglish
        ? `阶段 1/2：正在由 ${tier} 模型 (${modelName}) 进行英文金融推理...`
        : `正在由 ${tier} 模型 (${modelName}) 进行盘面分析...`;
    }
    return `阶段 2/2：正在由翻译模型 (${modelName}) 转为中文财经简报...`;
  };

  const formatResultMeta = (res: {
    tier: AITier;
    reasoningProvider: string;
    reasoningModel: string;
    reasoningMs: number;
    translatorProvider?: string;
    translatorModel?: string;
    translatorMs?: number;
  }) => {
    const rSec = (res.reasoningMs / 1000).toFixed(1);
    if (res.translatorModel && res.translatorMs !== undefined) {
      const tSec = (res.translatorMs / 1000).toFixed(1);
      const tProv = res.translatorProvider ? `${res.translatorProvider}·` : '';
      return `${res.tier} 英文推理 ${res.reasoningProvider}·${res.reasoningModel} (${rSec}s) → 翻译 ${tProv}${res.translatorModel} (${tSec}s)`;
    }
    return `${res.tier} 模型 ${res.reasoningProvider}·${res.reasoningModel} (${rSec}s)`;
  };

  const runInitialBrief = async (tierOverride?: AITier) => {
    const tier = tierOverride ?? selectedTier;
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

    const systemPrompt = getDeskBriefSystemPrompt(tier, settings.aiReasoningInEnglish);
    const userPrompt = settings.aiReasoningInEnglish
      ? `Generate an institutional Trading Desk Brief for ${info.displayCode} (${timeframe.toUpperCase()}) strictly grounded in the following live snapshot:\n\n${snapshot}`
      : `请基于以下真实实时数据，为我生成 ${info.displayCode} (${timeframe.toUpperCase()}) 的《交易台盘面与事件简报》：\n\n${snapshot}`;

    const messages: AIChatMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ];

    try {
      const res = await runTieredDeskChat({
        messages,
        tier,
        settings,
        temperature: 0.25,
        onStage: (st, m) => setStageText(formatStage(st, m, tier)),
      });

      // Keep English reasoning in conversation history for highest multi-turn accuracy
      const assistantHistoryContent = res.englishContent ?? res.content;
      setHistory([...messages, { role: 'assistant', content: assistantHistoryContent }]);
      setTurns([
        {
          role: 'assistant',
          content: res.content,
          englishContent: res.englishContent,
          reasoning: res.reasoning,
          meta: formatResultMeta(res),
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI 分析失败');
    } finally {
      setLoading(false);
      setStageText('');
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
        { role: 'system', content: getDeskBriefSystemPrompt(selectedTier, settings.aiReasoningInEnglish) },
        { role: 'user', content: `Live factual market snapshot:\n\n${snapshot}` },
      ];
    }

    const userMsgContent = settings.aiReasoningInEnglish
      ? `${q}\n\n(Respond strictly in concise institutional English grounded in the provided data.)`
      : q;

    const nextMessages: AIChatMessage[] = [
      ...baseHistory,
      { role: 'user', content: userMsgContent },
    ];
    setTurns((prev) => [...prev, { role: 'user', content: q }]);

    try {
      const res = await runTieredDeskChat({
        messages: nextMessages,
        tier: selectedTier,
        settings,
        temperature: 0.3,
        onStage: (st, m) => setStageText(formatStage(st, m, selectedTier)),
      });

      const assistantHistoryContent = res.englishContent ?? res.content;
      setHistory([...nextMessages, { role: 'assistant', content: assistantHistoryContent }]);
      setTurns((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: res.content,
          englishContent: res.englishContent,
          reasoning: res.reasoning,
          meta: formatResultMeta(res),
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI 回复失败');
    } finally {
      setLoading(false);
      setStageText('');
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
              title="配置各 AI 模块独立服务商与模型"
            >
              <Settings size={13} />
              <span>多模型路由配置</span>
            </button>
            <button className="tv-btn tv-btn-icon" onClick={onClose} title="关闭 (Esc)">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* 4-Tier Selector Bar */}
        <div className="tv-ai-tierbar">
          <div className="tv-ai-tier-pills">
            {AI_TIERS.map((t) => {
              const ep = resolveAIModuleEndpoint(settings, t.id);
              const ready = isAIModuleConfigured(settings, secretStatus, t.id);
              const isSelected = selectedTier === t.id;
              return (
                <button
                  key={t.id}
                  className={`tv-ai-tier-pill ${isSelected ? 'active' : ''}`}
                  onClick={() => setSelectedTier(t.id)}
                  title={`${t.name}：${t.desc}（${ep.providerName} / ${ep.model}）`}
                >
                  <span className="tv-ai-tier-code">
                    {t.shortLabel}
                    {!ready && <span style={{ color: '#ef5350', marginLeft: 4 }}>!</span>}
                  </span>
                  <span className="tv-ai-tier-model">
                    {ep.providerShortName} · {ep.model}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            className="tv-btn tv-btn-primary"
            style={{ height: 32, fontSize: 12.5, padding: '0 14px' }}
            disabled={loading}
            onClick={() => runInitialBrief(selectedTier)}
          >
            <RefreshCw size={12} className={loading ? 'tv-spin' : ''} />
            <span>{turns.length > 0 ? '重新诊断' : '生成盘面简报'}</span>
          </button>
        </div>

        {/* Pipeline & Context Strip */}
        <div className="tv-ai-contextbar tabular-nums">
          <span>
            真实上下文：{candles.length} 根 K 线 · MA/EMA/BOLL · {relatedNews.length} 条目标新闻
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Languages size={12} style={{ color: 'var(--accent)' }} />
            {settings.aiReasoningInEnglish
              ? settings.aiTranslateToZh
                ? `英文推理 (${activeTierLabel}) → 中文翻译 (${translatorLabel})`
                : `英文推理 (${activeTierLabel}) · 原文输出`
              : `中文直出 (${activeTierLabel})`}
          </span>
        </div>

        {/* Content body */}
        <div className="tv-ai-body" ref={bodyRef}>
          {!hasConfig && (
            <div className="tv-ai-empty">
              <Sparkles size={26} style={{ color: 'var(--accent)' }} />
              <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-bright)' }}>
                {selectedTier} 当前选定的服务商（{activeTierEp.providerName}）尚未配置 API Key
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', maxWidth: 460, lineHeight: 1.55 }}>
                各个 AI 模块已支持独立混搭（如 L1 用 DeepSeek、L2 用 OpenAI、L3 用 Gemini、翻译用 DeepSeek）。请在设置中为 <b>{activeTierEp.providerName}</b> 保存 Key，或把 {selectedTier} 切换到已配好 Key 的服务商。
              </div>
              <button className="tv-btn tv-btn-primary" onClick={onOpenAISettings}>
                前往「设置 → AI 分析引擎」配置
              </button>
            </div>
          )}

          {hasConfig && turns.length === 0 && !loading && !error && (
            <div className="tv-ai-empty">
              <Sparkles size={26} style={{ color: 'var(--accent)' }} />
              <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-bright)' }}>
                已选定 {AI_TIERS.find((t) => t.id === selectedTier)?.name}（{activeTierLabel}）
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', maxWidth: 480, lineHeight: 1.55 }}>
                系统将先把 {info.displayCode} 的真实 K 线、技术指标与目标新闻以英文送入 <b>{activeTierLabel}</b> 推理，再由独立翻译模块 <b>{translatorLabel}</b> 转为专业中文财经简报。
              </div>
              <button className="tv-btn tv-btn-primary" onClick={() => runInitialBrief(selectedTier)}>
                <Sparkles size={14} />
                <span>立即以 {selectedTier} 诊断 {info.displayCode}</span>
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
                  {turn.englishContent && (
                    <details className="tv-ai-reasoning">
                      <summary>查看英文原版推理（Original English Analysis）</summary>
                      <pre>{turn.englishContent}</pre>
                    </details>
                  )}
                  {turn.meta && (
                    <div className="tv-ai-meta">
                      {turn.meta} · 仅供分析参考，不构成投资建议
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}

          {loading && (
            <div className="tv-ai-loading">
              <span className="tv-spinner" />
              <span>{stageText || `正在由 ${activeTierLabel} 分析中...`}</span>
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
            placeholder={`使用当前 ${selectedTier} (${activeTierLabel}) 继续追问（支持中文提问，后台自动英文推理并翻译）...`}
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
