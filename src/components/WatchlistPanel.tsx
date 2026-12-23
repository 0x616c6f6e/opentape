import React, { useMemo, useState } from 'react';
import { Plus, Search, X, Zap } from 'lucide-react';
import {
  DEFAULT_CN_SYMBOLS,
  DEFAULT_CRYPTO_SYMBOLS,
  DEFAULT_US_SYMBOLS,
  formatPrice,
  formatVolume,
  getSymbolInfo,
  MarketType,
  SymbolInfo,
  TickerData,
} from '../types/market';
import { JevRegimeSignal } from '../services/jevService';

type WatchlistFilter = 'all' | MarketType;

interface WatchlistPanelProps {
  activeMarket: MarketType;
  activeSymbol: string;
  customSymbols: SymbolInfo[];
  removedKeys: string[];
  tickers: Record<string, TickerData>;
  jevRegimes: Record<string, JevRegimeSignal>;
  jevConfigured: boolean;
  jevScanning: boolean;
  onScanRegimes: (items: SymbolInfo[]) => void;
  onSelectSymbol: (symbol: string, market: MarketType) => void;
  onOpenAddSymbol: () => void;
  onRemoveSymbol: (item: SymbolInfo) => void;
  onRowContextMenu?: (e: React.MouseEvent, item: SymbolInfo) => void;
  onRestoreDefaults?: () => void;
}

export const WatchlistPanel: React.FC<WatchlistPanelProps> = ({
  activeMarket,
  activeSymbol,
  customSymbols,
  removedKeys,
  tickers,
  jevRegimes,
  jevConfigured,
  jevScanning,
  onScanRegimes,
  onSelectSymbol,
  onOpenAddSymbol,
  onRemoveSymbol,
  onRowContextMenu,
  onRestoreDefaults,
}) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<WatchlistFilter>('all');

  const removedSet = useMemo(() => new Set(removedKeys), [removedKeys]);

  const usSymbols = useMemo(() => {
    const map = new Map<string, SymbolInfo>();
    for (const s of DEFAULT_US_SYMBOLS) {
      if (!removedSet.has(`us:${s.symbol}`)) map.set(s.symbol, s);
    }
    for (const s of customSymbols) {
      if (s.market === 'us' && !removedSet.has(`us:${s.symbol}`)) map.set(s.symbol, s);
    }
    return Array.from(map.values());
  }, [customSymbols, removedSet]);

  const cnSymbols = useMemo(() => {
    const map = new Map<string, SymbolInfo>();
    for (const s of DEFAULT_CN_SYMBOLS) {
      if (!removedSet.has(`cn:${s.symbol}`)) map.set(s.symbol, s);
    }
    for (const s of customSymbols) {
      if (s.market === 'cn' && !removedSet.has(`cn:${s.symbol}`)) map.set(s.symbol, s);
    }
    return Array.from(map.values());
  }, [customSymbols, removedSet]);

  const cryptoSymbols = useMemo(() => {
    const map = new Map<string, SymbolInfo>();
    for (const s of DEFAULT_CRYPTO_SYMBOLS) {
      if (!removedSet.has(`crypto:${s.symbol}`)) map.set(s.symbol, s);
    }
    for (const s of customSymbols) {
      if (s.market === 'crypto' && !removedSet.has(`crypto:${s.symbol}`)) map.set(s.symbol, s);
    }
    return Array.from(map.values());
  }, [customSymbols, removedSet]);

  const matchesQuery = (s: SymbolInfo, q: string) =>
    !q ||
    s.symbol.toLowerCase().includes(q) ||
    s.displayCode.toLowerCase().includes(q) ||
    s.name.toLowerCase().includes(q) ||
    s.exchange.toLowerCase().includes(q);

  const q = query.trim().toLowerCase();
  const filteredUs = useMemo(
    () => (filter !== 'all' && filter !== 'us' ? [] : usSymbols.filter((s) => matchesQuery(s, q))),
    [filter, usSymbols, q]
  );
  const filteredCn = useMemo(
    () => (filter !== 'all' && filter !== 'cn' ? [] : cnSymbols.filter((s) => matchesQuery(s, q))),
    [filter, cnSymbols, q]
  );
  const filteredCrypto = useMemo(
    () =>
      filter !== 'all' && filter !== 'crypto' ? [] : cryptoSymbols.filter((s) => matchesQuery(s, q)),
    [filter, cryptoSymbols, q]
  );

  const activeInfo = getSymbolInfo(activeSymbol, activeMarket);
  const activeTicker = tickers[activeSymbol];
  const isUp = (activeTicker?.changePercent24h ?? 0) >= 0;

  let rangePercent = 50;
  if (activeTicker && activeTicker.high24h > activeTicker.low24h) {
    rangePercent = Math.max(
      0,
      Math.min(
        100,
        ((activeTicker.price - activeTicker.low24h) /
          (activeTicker.high24h - activeTicker.low24h)) *
          100
      )
    );
  }

  const renderRow = (item: SymbolInfo) => {
    const t = tickers[item.symbol];
    const up = (t?.changePercent24h ?? 0) >= 0;
    const isSelected = item.symbol === activeSymbol && item.market === activeMarket;
    const regime = jevRegimes[item.symbol];

    return (
      <div
        key={`${item.market}:${item.symbol}`}
        className={`tv-wl-row ${isSelected ? 'active' : ''}`}
        onClick={() => onSelectSymbol(item.symbol, item.market)}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onRowContextMenu?.(e, item);
        }}
      >
        <div className="tv-wl-sym">
          <span className="tv-wl-pair">
            {item.displayCode}
            <span className={`tv-badge-market mini ${item.market}`}>
              {item.market === 'us' ? '美股' : item.market === 'cn' ? 'A股' : '加密'}
            </span>
          </span>
          <span className="tv-wl-name">
            {item.name}
            {regime && (
              <span
                className={`tv-jev-regime-pill ${
                  regime.regime === 'strong_bull'
                    ? 'bg-up'
                    : regime.regime === 'strong_bear'
                    ? 'bg-down'
                    : 'warn'
                }`}
                title={`Jev System-1 状态扫描 · 动能 ${regime.momentumScore10}/10 (${regime.ms}ms)`}
              >
                ⚡{regime.label} {(regime.confidence * 100).toFixed(0)}%
              </span>
            )}
          </span>
        </div>

        <div className="tv-wl-price tabular-nums">
          {t ? formatPrice(t.price, item.pricePrecision) : '--'}
        </div>

        <div className={`tv-wl-chg tabular-nums ${t ? (up ? 'bg-up' : 'bg-down') : ''}`}>
          {t ? `${up ? '+' : ''}${t.changePercent24h.toFixed(2)}%` : '--'}
        </div>

        <button
          className="tv-wl-remove-btn"
          title={`从自选移除 ${item.displayCode}`}
          aria-label={`移除 ${item.displayCode}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemoveSymbol(item);
          }}
        >
          <X size={13} />
        </button>
      </div>
    );
  };

  return (
    <aside className="tv-watchlist" aria-label="全球自选行情">
      <div className="tv-wl-header">
        <span className="tv-wl-title">自选行情</span>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <div className="tv-wl-filters">
            <button
              className={`tv-wl-chip ${filter === 'all' ? 'active' : ''}`}
              onClick={() => setFilter('all')}
            >
              全部
            </button>
            <button
              className={`tv-wl-chip ${filter === 'us' ? 'active' : ''}`}
              onClick={() => setFilter('us')}
            >
              美股
            </button>
            <button
              className={`tv-wl-chip ${filter === 'cn' ? 'active' : ''}`}
              onClick={() => setFilter('cn')}
            >
              A股
            </button>
            <button
              className={`tv-wl-chip ${filter === 'crypto' ? 'active' : ''}`}
              onClick={() => setFilter('crypto')}
            >
              加密
            </button>
          </div>
          <button
            className="tv-wl-add-btn"
            onClick={onOpenAddSymbol}
            title="添加代码到自选行情"
            aria-label="添加代码"
          >
            <Plus size={16} />
          </button>
        </div>
      </div>

      <div className="tv-wl-search-wrap" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: 1 }}>
          <Search
            size={15}
            style={{
              position: 'absolute',
              left: 10,
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--text-secondary)',
              pointerEvents: 'none',
            }}
          />
          <input
            className="tv-wl-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="筛选美股 / A股 / 加密货币..."
          />
        </div>
        <button
          className="tv-jev-scan-btn"
          disabled={jevScanning}
          onClick={() => onScanRegimes([...filteredUs, ...filteredCn, ...filteredCrypto])}
          title={
            jevConfigured
              ? '使用 Jev 毫秒级并发扫描当前自选池盘面状态'
              : '点击配置 Jev API Key 后开启自选池状态扫描'
          }
        >
          <Zap size={13} />
          <span>{jevScanning ? '扫描中' : 'Jev 扫描'}</span>
        </button>
      </div>

      <div className="tv-wl-cols">
        <span>品种</span>
        <span style={{ textAlign: 'right', paddingRight: 10 }}>最新价</span>
        <span style={{ textAlign: 'right' }}>涨跌幅</span>
      </div>

      <div className="tv-wl-list">
        {filteredUs.length > 0 && (
          <>
            {filter === 'all' && (
              <div className="tv-wl-section">美股 · US STOCKS ({filteredUs.length})</div>
            )}
            {filteredUs.map(renderRow)}
          </>
        )}

        {filteredCn.length > 0 && (
          <>
            {filter === 'all' && (
              <div className="tv-wl-section">A股 · CHINA A-SHARES ({filteredCn.length})</div>
            )}
            {filteredCn.map(renderRow)}
          </>
        )}

        {filteredCrypto.length > 0 && (
          <>
            {filter === 'all' && (
              <div className="tv-wl-section">加密货币 · CRYPTO ({filteredCrypto.length})</div>
            )}
            {filteredCrypto.map(renderRow)}
          </>
        )}

        {filteredUs.length === 0 && filteredCn.length === 0 && filteredCrypto.length === 0 && (
          <div style={{ padding: '20px 12px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: 12 }}>
            <div>无匹配标的，按 Ctrl+K 可搜索全市场任意代码</div>
            {removedKeys.length > 0 && onRestoreDefaults && (
              <button
                className="tv-btn"
                style={{ marginTop: 10, height: 28, fontSize: 12 }}
                onClick={onRestoreDefaults}
              >
                恢复默认自选 ({removedKeys.length})
              </button>
            )}
          </div>
        )}
      </div>

      {/* Active Symbol Overview Card */}
      <div className="tv-detail-card">
        <div className="tv-detail-header">
          <div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontWeight: 700,
                fontSize: 13.5,
                color: 'var(--text-bright)',
              }}
            >
              <span>{activeInfo.displayCode}</span>
              <span className={`tv-badge-market mini ${activeMarket}`}>
                {activeMarket === 'us' ? '美股' : activeMarket === 'cn' ? 'A股' : '加密'}
              </span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              {activeInfo.name} · {activeInfo.exchange}
            </div>
          </div>
          {activeTicker && (
            <span className={`tv-wl-chg tabular-nums ${isUp ? 'bg-up' : 'bg-down'}`}>
              {isUp ? '+' : ''}
              {activeTicker.changePercent24h.toFixed(2)}%
            </span>
          )}
        </div>

        <div className={`tv-detail-price tabular-nums ${isUp ? 'text-up' : 'text-down'}`}>
          {activeTicker
            ? `${activeMarket === 'us' ? '$' : activeMarket === 'cn' ? '¥' : ''}${formatPrice(
                activeTicker.price,
                activeInfo.pricePrecision
              )}`
            : '--'}
        </div>

        {activeTicker && (
          <>
            <div className="tv-range-bar-wrap">
              <div className="tv-range-bar-labels tabular-nums">
                <span>低 {formatPrice(activeTicker.low24h, activeInfo.pricePrecision)}</span>
                <span>{activeMarket === 'crypto' ? '24h 区间' : '日内区间'}</span>
                <span>高 {formatPrice(activeTicker.high24h, activeInfo.pricePrecision)}</span>
              </div>
              <div className="tv-range-track">
                <div className="tv-range-fill" style={{ width: `${rangePercent}%` }} />
                <div className="tv-range-thumb" style={{ left: `${rangePercent}%` }} />
              </div>
            </div>

            <div className="tv-detail-grid tabular-nums">
              <div className="tv-stat-box">
                <span className="tv-stat-label">
                  {activeMarket === 'crypto' ? '24h 成交量' : '成交量 (股)'}
                </span>
                <span className="tv-stat-val">{formatVolume(activeTicker.volume24h)}</span>
              </div>
              <div className="tv-stat-box">
                <span className="tv-stat-label">
                  {activeMarket === 'us'
                    ? '成交额 (USD)'
                    : activeMarket === 'cn'
                    ? '成交额 (CNY)'
                    : '24h 成交额 (USDT)'}
                </span>
                <span className="tv-stat-val">
                  {activeMarket === 'cn' ? '¥' : '$'}
                  {formatVolume(activeTicker.quoteVolume24h)}
                </span>
              </div>
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
