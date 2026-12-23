import React, { useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  ExternalLink,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { getSymbolInfo, MarketType } from '../types/market';
import {
  formatRelativeTime,
  NewsArticle,
  NewsMonitorConfig,
  NewsSentiment,
} from '../services/newsMonitorService';
import { AINewsInsight } from '../services/aiAnalysisService';
import { JevNewsScore } from '../services/jevService';

interface NewsMonitorPanelProps {
  activeSymbol: string;
  activeMarket: MarketType;
  config: NewsMonitorConfig;
  articles: NewsArticle[];
  aiInsights: Record<string, AINewsInsight>;
  analyzingIds: Record<string, boolean>;
  aiConfigured: boolean;
  webhookConfigured?: boolean;
  jevScores: Record<string, JevNewsScore>;
  jevConfigured: boolean;
  jevScanning?: boolean;
  jevScreening: boolean;
  sources: string[];
  lastFetchedAt: number | null;
  collecting: boolean;
  error: string | null;
  onUpdateConfig: (patch: Partial<NewsMonitorConfig>) => void;
  onCollectNow: () => void;
  onAnalyzeNews: (article: NewsArticle) => void;
  onPushNewsWebhook?: (article: NewsArticle, insight: AINewsInsight) => void;
  onBatchAnalyzeTop: (items: NewsArticle[]) => void;
  onJevScreenBatch: (items: NewsArticle[]) => void;
  onSelectSymbol: (symbol: string, market: MarketType) => void;
  onMarkAllRead: () => void;
}

type FeedFilter = 'all' | 'active' | NewsSentiment;

function inferMarketFromInput(raw: string): { symbol: string; market: MarketType } | null {
  const clean = raw.trim().toUpperCase().replace(/[^A-Z0-9.-]/g, '');
  if (!clean) return null;
  if (/^(SH|SZ|BJ)\d{6}$/.test(clean)) {
    return { symbol: clean, market: 'cn' };
  }
  if (/^\d{6}$/.test(clean)) {
    const prefix = /^(6|5|9)/.test(clean) ? 'SH' : /^(4|8|92)/.test(clean) ? 'BJ' : 'SZ';
    return { symbol: `${prefix}${clean}`, market: 'cn' };
  }
  if (clean.endsWith('USDT')) {
    return { symbol: clean, market: 'crypto' };
  }
  const cryptoShort = ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'DOGE', 'ADA', 'AVAX', 'LINK', 'SUI'];
  if (cryptoShort.includes(clean)) {
    return { symbol: `${clean}USDT`, market: 'crypto' };
  }
  return { symbol: clean, market: 'us' };
}

export const NewsMonitorPanel: React.FC<NewsMonitorPanelProps> = ({
  activeSymbol,
  activeMarket,
  config,
  articles,
  aiInsights,
  analyzingIds,
  aiConfigured,
  webhookConfigured,
  jevScores,
  jevConfigured,
  jevScreening,
  sources,
  lastFetchedAt,
  collecting,
  error,
  onUpdateConfig,
  onCollectNow,
  onAnalyzeNews,
  onPushNewsWebhook,
  onBatchAnalyzeTop,
  onJevScreenBatch,
  onSelectSymbol,
  onMarkAllRead,
}) => {
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
  const [showConfig, setShowConfig] = useState<boolean>(true);
  const [targetInput, setTargetInput] = useState('');
  const [kwInput, setKwInput] = useState('');

  const handleAddTarget = () => {
    const parsed = inferMarketFromInput(targetInput);
    if (!parsed) return;
    const exists = config.targets.some(
      (t) => t.symbol === parsed.symbol && t.market === parsed.market
    );
    if (!exists) {
      onUpdateConfig({ targets: [...config.targets, parsed] });
    }
    setTargetInput('');
  };

  const handleRemoveTarget = (symbol: string, market: MarketType) => {
    onUpdateConfig({
      targets: config.targets.filter((t) => !(t.symbol === symbol && t.market === market)),
    });
  };

  const handleAddKeyword = () => {
    const clean = kwInput.trim();
    if (!clean) return;
    if (!config.keywords.some((k) => k.toLowerCase() === clean.toLowerCase())) {
      onUpdateConfig({ keywords: [...config.keywords, clean] });
    }
    setKwInput('');
  };

  const handleRemoveKeyword = (kw: string) => {
    onUpdateConfig({ keywords: config.keywords.filter((k) => k !== kw) });
  };

  const handleToggleDesktopNotify = async () => {
    if (!config.desktopNotify) {
      if ('Notification' in window) {
        if (Notification.permission === 'default') {
          const perm = await Notification.requestPermission();
          if (perm !== 'granted') return;
        } else if (Notification.permission === 'denied') {
          return;
        }
      }
      onUpdateConfig({ desktopNotify: true });
    } else {
      onUpdateConfig({ desktopNotify: false });
    }
  };

  const filteredArticles = useMemo(() => {
    return articles.filter((a) => {
      if (config.onlyKeywordMatches && a.matchedKeywords.length === 0) return false;
      if (feedFilter === 'active') {
        return a.symbol === activeSymbol;
      }
      if (feedFilter === 'bullish' || feedFilter === 'bearish' || feedFilter === 'event') {
        return a.sentiment === feedFilter;
      }
      return true;
    });
  }, [articles, config.onlyKeywordMatches, feedFilter, activeSymbol]);

  const newCount = useMemo(() => articles.filter((a) => a.isNew).length, [articles]);

  const lastTimeLabel = lastFetchedAt
    ? new Date(lastFetchedAt * 1000).toTimeString().slice(0, 8)
    : '--:--:--';

  return (
    <div className="tv-news-panel">
      {/* Status & Controls Bar */}
      <div className="tv-news-ctrlbar">
        <button
          className={`tv-news-power ${config.enabled ? 'on' : ''}`}
          onClick={() => onUpdateConfig({ enabled: !config.enabled })}
          title={config.enabled ? '暂停自动轮询监控' : '开启主动后台新闻监控'}
        >
          {config.enabled ? <Pause size={12} /> : <Play size={12} />}
          <span>{config.enabled ? '监控中' : '已暂停'}</span>
        </button>

        <select
          className="tv-news-select"
          value={config.intervalSeconds}
          onChange={(e) => onUpdateConfig({ intervalSeconds: Number(e.target.value) })}
          title="自动收集频率"
        >
          <option value={30}>30秒</option>
          <option value={60}>1分钟</option>
          <option value={180}>3分钟</option>
          <option value={300}>5分钟</option>
          <option value={0}>仅手动</option>
        </select>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 'auto' }}>
          <button
            className={`tv-btn tv-btn-icon ${config.soundAlert ? 'active' : ''}`}
            style={{ width: 30, height: 30 }}
            onClick={() => onUpdateConfig({ soundAlert: !config.soundAlert })}
            title={config.soundAlert ? '新消息提示音：开' : '新消息提示音：关'}
          >
            {config.soundAlert ? <Volume2 size={15} /> : <VolumeX size={15} />}
          </button>

          <button
            className={`tv-btn tv-btn-icon ${config.desktopNotify ? 'active' : ''}`}
            style={{ width: 30, height: 30 }}
            onClick={handleToggleDesktopNotify}
            title={config.desktopNotify ? '桌面系统通知：开' : '点击开启桌面系统推送通知'}
          >
            {config.desktopNotify ? <Bell size={15} /> : <BellOff size={15} />}
          </button>

          <button
            className={`tv-btn tv-btn-icon ${showConfig ? 'active' : ''}`}
            style={{ width: 30, height: 30 }}
            onClick={() => setShowConfig((v) => !v)}
            title="展开/收起监控目标与关键词设置"
          >
            <SlidersHorizontal size={15} />
          </button>

          <button
            className="tv-btn tv-btn-icon"
            style={{ width: 30, height: 30 }}
            onClick={onCollectNow}
            disabled={collecting}
            title="立即主动收集最新新闻"
          >
            <RefreshCw size={15} className={collecting ? 'tv-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Collapsible Monitor Target & Keyword Configuration */}
      {showConfig && (
        <div className="tv-news-config">
          <div className="tv-news-cfg-head">
            <span>监控目标</span>
            <label className="tv-news-inline-check">
              <input
                type="checkbox"
                checked={config.followActiveSymbol}
                onChange={(e) => onUpdateConfig({ followActiveSymbol: e.target.checked })}
              />
              <span>自动跟随当前 ({getSymbolInfo(activeSymbol, activeMarket).displayCode})</span>
            </label>
          </div>

          <div className="tv-chip-wrap">
            {config.targets.map((t) => (
              <span key={`${t.market}:${t.symbol}`} className="tv-target-chip">
                <button
                  className="tv-target-chip-lbl"
                  onClick={() => onSelectSymbol(t.symbol, t.market)}
                  title="点击切换主图"
                >
                  {getSymbolInfo(t.symbol, t.market).displayCode}
                </button>
                <button
                  className="tv-target-chip-x"
                  onClick={() => handleRemoveTarget(t.symbol, t.market)}
                  title="移除监控"
                >
                  <X size={10} />
                </button>
              </span>
            ))}
          </div>

          <div className="tv-news-add-row">
            <input
              className="tv-news-mini-input"
              value={targetInput}
              onChange={(e) => setTargetInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddTarget()}
              placeholder="添加监控代码（如 PLTR、ETH）..."
            />
            <button className="tv-news-mini-btn" onClick={handleAddTarget} title="添加目标">
              <Plus size={13} />
            </button>
          </div>

          <div className="tv-news-cfg-head" style={{ marginTop: 8 }}>
            <span>关键词触发 / 高亮</span>
            <label className="tv-news-inline-check">
              <input
                type="checkbox"
                checked={config.onlyKeywordMatches}
                onChange={(e) => onUpdateConfig({ onlyKeywordMatches: e.target.checked })}
              />
              <span>仅看命中</span>
            </label>
          </div>

          <div className="tv-chip-wrap">
            {config.keywords.map((kw) => (
              <span key={kw} className="tv-kw-chip">
                <span>{kw}</span>
                <button
                  className="tv-target-chip-x"
                  onClick={() => handleRemoveKeyword(kw)}
                  title="移除关键词"
                >
                  <X size={10} />
                </button>
              </span>
            ))}
          </div>

          <div className="tv-news-add-row">
            <input
              className="tv-news-mini-input"
              value={kwInput}
              onChange={(e) => setKwInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddKeyword()}
              placeholder="添加监控关键词（如 财报、Fed、回购）..."
            />
            <button className="tv-news-mini-btn" onClick={handleAddKeyword} title="添加关键词">
              <Plus size={13} />
            </button>
          </div>

          <label className="tv-news-inline-check" style={{ marginTop: 6 }}>
            <input
              type="checkbox"
              checked={config.includeCnMacro}
              onChange={(e) => onUpdateConfig({ includeCnMacro: e.target.checked })}
            />
            <span>同步收集新浪美股中文滚动快讯</span>
          </label>
        </div>
      )}

      {/* Filter Bar & Scan Meta */}
      <div className="tv-news-filterbar">
        <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
          {(
            [
              { key: 'all', label: '全部' },
              { key: 'active', label: '当前' },
              { key: 'bullish', label: '利好' },
              { key: 'bearish', label: '利空' },
              { key: 'event', label: '重点' },
            ] as const
          ).map((f) => (
            <button
              key={f.key}
              className={`tv-wl-chip ${feedFilter === f.key ? 'active' : ''}`}
              onClick={() => setFeedFilter(f.key)}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
          <button
            className="tv-wl-chip tv-jev-chip"
            disabled={jevScreening}
            onClick={() => onJevScreenBatch(filteredArticles.slice(0, 10))}
            title={
              jevConfigured
                ? '使用 Jev 毫秒级并发初筛前 10 条新闻（利好/利空概率 + 影响分）'
                : '点击前往设置填入 Jev API Key'
            }
          >
            <Zap size={12} />
            <span>{jevScreening ? 'Jev 筛中' : 'Jev 初筛'}</span>
          </button>

          <button
            className="tv-wl-chip"
            style={{ color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: 3 }}
            onClick={() => onBatchAnalyzeTop(filteredArticles.slice(0, 5))}
            title={aiConfigured ? '使用 L1 极速模型英文评估 + 翻译模型批量解读前 5 条新闻' : '点击配置 AI Key 后启用'}
          >
            <Sparkles size={12} />
            <span>L1 批量筛</span>
          </button>

          {newCount > 0 && (
            <button
              className="tv-wl-chip"
              style={{ color: 'var(--accent)' }}
              onClick={onMarkAllRead}
            >
              已读 ({newCount})
            </button>
          )}
        </div>
      </div>

      <div className="tv-news-meta tabular-nums">
        <span>扫描 {lastTimeLabel}</span>
        <span>{sources.length > 0 ? sources.join(' · ') : '等待收集'}</span>
      </div>

      {/* Article Feed */}
      <div className="tv-news-list">
        {error && (
          <div style={{ padding: 12, color: 'var(--down)', fontSize: 12 }}>
            采集异常：{error}
          </div>
        )}

        {!collecting && filteredArticles.length === 0 && !error && (
          <div style={{ padding: '24px 12px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: 12 }}>
            暂无符合条件的监控新闻，点击右上角刷新或调整筛选条件。
          </div>
        )}

        {filteredArticles.map((item) => {
          const isMacro = item.symbol === 'MARKET';
          const info = isMacro ? null : getSymbolInfo(item.symbol, item.market);
          return (
            <article key={item.id} className={`tv-news-card ${item.isNew ? 'is-new' : ''}`}>
              <div className="tv-news-card-top">
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                  {item.isNew && <span className="tv-news-newdot">NEW</span>}
                  {isMacro ? (
                    <span className="tv-badge-market mini us">美股快讯</span>
                  ) : (
                    <button
                      className={`tv-badge-market mini ${item.market}`}
                      style={{ border: 'none', cursor: 'pointer' }}
                      onClick={() => onSelectSymbol(item.symbol, item.market)}
                      title="点击查看该标的 K 线"
                    >
                      {info?.displayCode ?? item.symbol}
                    </button>
                  )}

                  {item.sentiment === 'bullish' && (
                    <span className="tv-sent-tag bg-up">利好</span>
                  )}
                  {item.sentiment === 'bearish' && (
                    <span className="tv-sent-tag bg-down">利空</span>
                  )}
                  {item.sentiment === 'event' && (
                    <span className="tv-sent-tag event">重点</span>
                  )}
                </div>

                <span className="tv-news-time tabular-nums">
                  {formatRelativeTime(item.publishedAt)}
                </span>
              </div>

              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="tv-news-title"
              >
                {item.title}
              </a>

              {item.summary && (
                <p className="tv-news-summary">{item.summary}</p>
              )}

              {jevScores[item.id] && (
                <div className="tv-jev-strip tabular-nums">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 700 }}>
                    <Zap size={12} style={{ color: '#f59e0b' }} />
                    <span>Jev</span>
                    <span
                      className={
                        jevScores[item.id].sentiment === 'bullish'
                          ? 'text-up'
                          : jevScores[item.id].sentiment === 'bearish'
                          ? 'text-down'
                          : ''
                      }
                    >
                      {jevScores[item.id].sentiment === 'bullish'
                        ? '利好'
                        : jevScores[item.id].sentiment === 'bearish'
                        ? '利空'
                        : '中性'}{' '}
                      {(jevScores[item.id].sentimentConfidence * 100).toFixed(0)}%
                    </span>
                  </span>
                  <span>影响 {jevScores[item.id].impactScore10}/10</span>
                  <span>突发 {(jevScores[item.id].breakingProb * 100).toFixed(0)}%</span>
                  <span style={{ color: 'var(--text-muted)' }}>{jevScores[item.id].ms}ms</span>
                </div>
              )}

              {aiInsights[item.id] && (
                <div className="tv-news-ai-box">
                  <div className="tv-news-ai-head">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Sparkles size={11} style={{ color: 'var(--accent)' }} />
                      <span>
                        {aiInsights[item.id].tier} · 影响 {aiInsights[item.id].impactScore}/10
                      </span>
                      <span>· {aiInsights[item.id].novelty}</span>
                    </span>
                    <span
                      className={`tv-sent-tag ${
                        aiInsights[item.id].sentiment === 'bullish'
                          ? 'bg-up'
                          : aiInsights[item.id].sentiment === 'bearish'
                          ? 'bg-down'
                          : 'event'
                      }`}
                    >
                      {aiInsights[item.id].sentiment === 'bullish'
                        ? 'AI 利好'
                        : aiInsights[item.id].sentiment === 'bearish'
                        ? 'AI 利空'
                        : 'AI 中性'}
                    </span>
                  </div>
                  <div className="tv-news-ai-summary">{aiInsights[item.id].zhSummary}</div>
                  {aiInsights[item.id].reason && (
                    <div className="tv-news-ai-reason">{aiInsights[item.id].reason}</div>
                  )}
                  <div className="tv-news-ai-foot">
                    <div className="tv-news-ai-trace">
                      {aiInsights[item.id].provider
                        ? `${aiInsights[item.id].provider}·${aiInsights[item.id].model}`
                        : aiInsights[item.id].model}
                      {aiInsights[item.id].translatorModel
                        ? ` → 译 ${
                            aiInsights[item.id].translatorProvider
                              ? `${aiInsights[item.id].translatorProvider}·`
                              : ''
                          }${aiInsights[item.id].translatorModel}`
                        : ''}
                    </div>
                    {onPushNewsWebhook && (
                      <button
                        className="tv-news-wh-btn"
                        onClick={() => onPushNewsWebhook(item, aiInsights[item.id])}
                        title={
                          webhookConfigured
                            ? '立即推送此 AI 信号到 Webhook'
                            : '点击前往配置 Webhook 推送地址'
                        }
                      >
                        <Send size={10} />
                        <span>推送</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="tv-news-card-foot">
                <span className="tv-news-source">{item.source}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  {item.matchedKeywords.slice(0, 2).map((kw) => (
                    <span key={kw} className="tv-news-kw-hit">
                      #{kw}
                    </span>
                  ))}
                  <button
                    className="tv-news-ai-btn"
                    disabled={Boolean(analyzingIds[item.id])}
                    onClick={() => onAnalyzeNews(item)}
                    title="使用 AI 解读此条新闻并打影响分"
                  >
                    <Sparkles size={10} />
                    <span>{analyzingIds[item.id] ? '解读中' : aiInsights[item.id] ? '重读' : 'AI解读'}</span>
                  </button>
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="tv-news-ext"
                    title="打开原文"
                  >
                    <ExternalLink size={11} />
                  </a>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
};
