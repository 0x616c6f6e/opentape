import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart2,
  Camera,
  ChevronDown,
  LogOut,
  Maximize2,
  Moon,
  PanelRight,
  Radio,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Sun,
  TrendingUp,
} from 'lucide-react';
import {
  ChartType,
  ConnectionStatus,
  formatPrice,
  getSymbolInfo,
  IndicatorConfig,
  MarketType,
  ThemeMode,
  TickerData,
  Timeframe,
  TIMEFRAMES,
} from '../types/market';
import { GoogleUser } from '../services/authService';

interface TopToolbarProps {
  market: MarketType;
  symbol: string;
  ticker?: TickerData;
  timeframe: Timeframe;
  chartType: ChartType;
  indicators: IndicatorConfig;
  connectionStatus: ConnectionStatus;
  activeProviderLabel: string;
  proxyEnabled: boolean;
  newsMonitoring: boolean;
  unreadNewsCount: number;
  user: GoogleUser | null;
  theme: ThemeMode;
  showWatchlist: boolean;
  onOpenSymbolSearch: () => void;
  onOpenSettings: (tab?: 'appearance' | 'chart' | 'network' | 'ai') => void;
  onOpenNewsMonitor: () => void;
  onOpenAIDesk: () => void;
  onLogout: () => void;
  onTimeframeChange: (tf: Timeframe) => void;
  onChartTypeChange: (type: ChartType) => void;
  onToggleIndicator: (key: keyof IndicatorConfig) => void;
  onRefresh: () => void;
  onToggleTheme: () => void;
  onFitContent: () => void;
  onScreenshot: () => void;
  onToggleWatchlist: () => void;
}

const CHART_TYPES: { value: ChartType; label: string }[] = [
  { value: 'candlestick', label: '实心 K 线' },
  { value: 'hollow', label: '空心 K 线' },
  { value: 'line', label: '收盘折线' },
  { value: 'area', label: '山峰面积图' },
];

const INDICATOR_ITEMS: { key: keyof IndicatorConfig; label: string; color: string }[] = [
  { key: 'ma7', label: 'MA 7（短期均线）', color: '#f59e0b' },
  { key: 'ma25', label: 'MA 25（中期均线）', color: '#ec4899' },
  { key: 'ma99', label: 'MA 99（长期均线）', color: '#8b5cf6' },
  { key: 'ema20', label: 'EMA 20（指数均线）', color: '#06b6d4' },
  { key: 'boll', label: 'BOLL（布林带 20,2）', color: '#3b82f6' },
  { key: 'volume', label: 'VOL（成交量柱）', color: '#26a69a' },
];

export const TopToolbar: React.FC<TopToolbarProps> = ({
  market,
  symbol,
  ticker,
  timeframe,
  chartType,
  indicators,
  connectionStatus,
  activeProviderLabel,
  proxyEnabled,
  newsMonitoring,
  unreadNewsCount,
  user,
  theme,
  showWatchlist,
  onOpenSymbolSearch,
  onOpenSettings,
  onOpenNewsMonitor,
  onOpenAIDesk,
  onLogout,
  onTimeframeChange,
  onChartTypeChange,
  onToggleIndicator,
  onRefresh,
  onToggleTheme,
  onFitContent,
  onScreenshot,
  onToggleWatchlist,
}) => {
  const [openMenu, setOpenMenu] = useState<'chart' | 'indicators' | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const info = getSymbolInfo(symbol, market);
  const activeIndicatorCount = Object.values(indicators).filter(Boolean).length;
  const isPositive = (ticker?.changePercent24h ?? 0) >= 0;

  const statusText =
    connectionStatus === 'live'
      ? activeProviderLabel
      : connectionStatus === 'error'
      ? '连接失败'
      : connectionStatus === 'reconnecting'
      ? '重连中...'
      : '连接中...';

  return (
    <header className="tv-topbar" ref={toolbarRef}>
      <div className="tv-topbar-group">
        <div className="tv-brand" title="OpenTape 统一实时看盘终端">
          <div className="tv-brand-logo">OT</div>
          <span>OpenTape</span>
        </div>

        <div className="tv-divider-v" />

        <button
          className="tv-symbol-btn"
          onClick={onOpenSymbolSearch}
          title="搜索任意美股或加密货币 (Ctrl+K)"
        >
          <Search size={14} style={{ color: 'var(--text-secondary)' }} />
          <span>{info.displayCode}</span>
          <span className={`tv-badge-market ${market}`}>
            {market === 'us' ? '美股' : market === 'cn' ? 'A股' : '加密'}
          </span>
          <span className="tv-symbol-kbd">⌘K</span>
        </button>

        {ticker && (
          <div className="tv-price-chip tabular-nums">
            <span className={`tv-price-chip-val ${isPositive ? 'text-up' : 'text-down'}`}>
              {market === 'us' ? '$' : market === 'cn' ? '¥' : ''}
              {formatPrice(ticker.price, info.pricePrecision)}
            </span>
            <span className={`tv-price-chip-chg ${isPositive ? 'bg-up' : 'bg-down'}`}>
              {isPositive ? '+' : ''}
              {ticker.changePercent24h.toFixed(2)}%
            </span>
          </div>
        )}

        <div className="tv-divider-v" />

        <div className="tv-topbar-group" role="group" aria-label="K线周期">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf.value}
              className={`tv-btn ${timeframe === tf.value ? 'active' : ''}`}
              onClick={() => onTimeframeChange(tf.value)}
            >
              {tf.label}
            </button>
          ))}
        </div>

        <div className="tv-divider-v" />

        {/* Chart Type Popover */}
        <div className="tv-popover-wrap">
          <button
            className={`tv-btn ${openMenu === 'chart' ? 'active' : ''}`}
            onClick={() => setOpenMenu(openMenu === 'chart' ? null : 'chart')}
            title="图表类型"
          >
            {chartType === 'line' || chartType === 'area' ? (
              <TrendingUp size={15} />
            ) : (
              <BarChart2 size={15} />
            )}
            <span>{CHART_TYPES.find((c) => c.value === chartType)?.label}</span>
            <ChevronDown size={13} />
          </button>

          {openMenu === 'chart' && (
            <div className="tv-popover">
              <div className="tv-popover-title">图表样式</div>
              {CHART_TYPES.map((ct) => (
                <button
                  key={ct.value}
                  className={`tv-popover-item ${chartType === ct.value ? 'active' : ''}`}
                  onClick={() => {
                    onChartTypeChange(ct.value);
                    setOpenMenu(null);
                  }}
                >
                  <span>{ct.label}</span>
                  {chartType === ct.value && <span>✓</span>}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Indicators Popover */}
        <div className="tv-popover-wrap">
          <button
            className={`tv-btn ${openMenu === 'indicators' ? 'active' : ''}`}
            onClick={() => setOpenMenu(openMenu === 'indicators' ? null : 'indicators')}
            title="技术指标"
          >
            <SlidersHorizontal size={15} />
            <span>指标</span>
            <span
              style={{
                fontSize: 10.5,
                padding: '0 5px',
                borderRadius: 10,
                background: 'var(--bg-active)',
                color: 'var(--accent)',
                fontWeight: 700,
              }}
            >
              {activeIndicatorCount}
            </span>
          </button>

          {openMenu === 'indicators' && (
            <div className="tv-popover" style={{ minWidth: 230 }}>
              <div className="tv-popover-title">叠加技术指标</div>
              {INDICATOR_ITEMS.map((item) => {
                const enabled = indicators[item.key];
                return (
                  <button
                    key={item.key}
                    className={`tv-popover-item ${enabled ? 'active' : ''}`}
                    onClick={() => onToggleIndicator(item.key)}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <span className="tv-swatch" style={{ background: item.color }} />
                      <span>{item.label}</span>
                    </span>
                    <span style={{ fontSize: 12 }}>{enabled ? '开' : '关'}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right Action Group */}
      <div className="tv-topbar-group">
        <button
          className="tv-status-pill"
          onClick={() => onOpenSettings('network')}
          title="点击打开行情与代理设置"
        >
          <span
            className={`tv-dot ${
              connectionStatus === 'live'
                ? 'live'
                : connectionStatus === 'error'
                ? 'error'
                : 'connecting'
            }`}
          />
          <span>{statusText}</span>
          {proxyEnabled && (
            <span
              style={{
                fontSize: 10,
                padding: '0 4px',
                borderRadius: 3,
                background: 'var(--bg-active)',
                color: 'var(--accent)',
              }}
            >
              代理
            </span>
          )}
        </button>

        <button
          className="tv-btn tv-btn-ai"
          onClick={onOpenAIDesk}
          title="AI 交易台盘面诊断（结合实时 K 线 + 技术指标 + 目标新闻）"
        >
          <Sparkles size={14} />
          <span>AI 诊断</span>
        </button>

        <button
          className={`tv-btn ${unreadNewsCount > 0 ? 'active' : ''}`}
          style={{ position: 'relative' }}
          onClick={onOpenNewsMonitor}
          title={newsMonitoring ? '目标新闻主动监控（运行中）' : '打开目标新闻监控面板'}
        >
          <Radio
            size={14}
            style={{ color: newsMonitoring ? 'var(--up)' : 'var(--text-secondary)' }}
          />
          <span>新闻监控</span>
          {unreadNewsCount > 0 && (
            <span className="tv-unread-pill">{unreadNewsCount > 99 ? '99+' : unreadNewsCount}</span>
          )}
        </button>

        <button className="tv-btn tv-btn-icon" onClick={onRefresh} title="立即刷新行情">
          <RefreshCw size={14} />
        </button>

        <div className="tv-divider-v" />

        <button className="tv-btn tv-btn-icon" onClick={onFitContent} title="重置视图 / 适配全部 K 线">
          <Maximize2 size={15} />
        </button>

        <button className="tv-btn tv-btn-icon" onClick={onScreenshot} title="导出图表快照 PNG">
          <Camera size={15} />
        </button>

        <button
          className="tv-btn tv-btn-icon"
          onClick={onToggleTheme}
          title={theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
        >
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        </button>

        <button
          className="tv-btn tv-btn-icon"
          onClick={() => onOpenSettings('appearance')}
          title="终端设置（红绿涨跌 / 代理 / 图表偏好，Ctrl+,）"
        >
          <Settings size={15} />
        </button>

        <button
          className={`tv-btn tv-btn-icon ${showWatchlist ? 'active' : ''}`}
          onClick={onToggleWatchlist}
          title="展开 / 收起自选行情栏"
        >
          <PanelRight size={15} />
        </button>

        {user && (
          <div className="tv-user-chip" title={`${user.name} (${user.email})`}>
            {user.picture ? (
              <img
                src={user.picture}
                alt={user.name}
                className="tv-user-avatar"
                referrerPolicy="no-referrer"
              />
            ) : (
              <span className="tv-user-avatar-fallback">
                {(user.email[0] || 'G').toUpperCase()}
              </span>
            )}
            <button
              className="tv-btn tv-btn-icon"
              style={{ width: 26, height: 26 }}
              onClick={onLogout}
              title={`退出登录 (${user.email})`}
            >
              <LogOut size={14} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
