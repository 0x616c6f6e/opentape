import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Plus, Search, X } from 'lucide-react';
import {
  DEFAULT_CRYPTO_SYMBOLS,
  DEFAULT_US_SYMBOLS,
  formatPrice,
  MarketType,
  SymbolInfo,
  TickerData,
  TOKENIZED_US_SYMBOLS,
} from '../types/market';

type SearchTab = 'all' | MarketType | 'tokenized';
export type SymbolSearchMode = 'switch' | 'add';

interface SymbolSearchModalProps {
  open: boolean;
  mode?: SymbolSearchMode;
  activeSymbol: string;
  activeMarket: MarketType;
  watchlistKeys: Set<string>;
  tickers: Record<string, TickerData>;
  onClose: () => void;
  onSelect: (symbol: string, targetMarket: MarketType) => void;
  onToggleWatchlist: (symbol: string, targetMarket: MarketType) => void;
}

export const SymbolSearchModal: React.FC<SymbolSearchModalProps> = ({
  open,
  mode = 'switch',
  activeSymbol,
  activeMarket,
  watchlistKeys,
  tickers,
  onClose,
  onSelect,
  onToggleWatchlist,
}) => {
  const [tab, setTab] = useState<SearchTab>('all');
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setTab('all');
      setQuery('');
      setSelectedIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const items = useMemo<SymbolInfo[]>(() => {
    const q = query.trim().toUpperCase();
    const baseList =
      tab === 'us'
        ? DEFAULT_US_SYMBOLS
        : tab === 'crypto'
        ? DEFAULT_CRYPTO_SYMBOLS
        : tab === 'tokenized'
        ? TOKENIZED_US_SYMBOLS
        : [...DEFAULT_US_SYMBOLS, ...TOKENIZED_US_SYMBOLS, ...DEFAULT_CRYPTO_SYMBOLS];

    const filtered = baseList.filter(
      (s) =>
        !q ||
        s.symbol.includes(q) ||
        s.displayCode.toUpperCase().includes(q) ||
        s.name.toUpperCase().includes(q) ||
        s.exchange.toUpperCase().includes(q)
    );

    if (q.length >= 1) {
      const cleanUs = q.replace(/[^A-Z0-9.-]/g, '');
      const cleanCrypto = q.replace(/[^A-Z0-9]/g, '');
      const normalizedCrypto = cleanCrypto.endsWith('USDT') ? cleanCrypto : `${cleanCrypto}USDT`;

      if ((tab === 'all' || tab === 'us') && cleanUs && !cleanUs.endsWith('USDT')) {
        if (!filtered.some((s) => s.market === 'us' && s.symbol === cleanUs)) {
          filtered.push({
            symbol: cleanUs,
            market: 'us',
            displayCode: cleanUs,
            quoteAsset: 'USD',
            name: `加载美股标的 ${cleanUs}`,
            exchange: 'US Stock',
            pricePrecision: 2,
          });
        }
      }

      if ((tab === 'all' || tab === 'tokenized') && cleanCrypto.length >= 2) {
        const stem = cleanCrypto.replace(/USDT$/, '').replace(/(X|ON|G)$/, '');
        const xSym = `${stem}XUSDT`;
        if (stem.length >= 2 && !filtered.some((s) => s.market === 'crypto' && s.symbol === xSym)) {
          filtered.push({
            symbol: xSym,
            market: 'crypto',
            displayCode: `${stem}X/USDT`,
            quoteAsset: 'USDT',
            name: `加载美股 USDT 代币 ${stem}X (xStocks)`,
            exchange: 'Gate xStocks',
            pricePrecision: 2,
          });
        }
      }

      if ((tab === 'all' || tab === 'crypto') && cleanCrypto.length >= 2) {
        if (!filtered.some((s) => s.market === 'crypto' && s.symbol === normalizedCrypto)) {
          filtered.push({
            symbol: normalizedCrypto,
            market: 'crypto',
            displayCode: `${normalizedCrypto.replace(/USDT$/, '')}/USDT`,
            quoteAsset: 'USDT',
            name: `加载加密货币现货 ${normalizedCrypto}`,
            exchange: 'Crypto Spot',
            pricePrecision: 4,
          });
        }
      }
    }

    return filtered;
  }, [query, tab]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query, tab]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && items[selectedIdx]) {
      const target = items[selectedIdx];
      if (mode === 'add') {
        onToggleWatchlist(target.symbol, target.market);
      } else {
        onSelect(target.symbol, target.market);
        onClose();
      }
    }
  };

  return (
    <div className="tv-modal-backdrop" onMouseDown={onClose}>
      <div className="tv-modal" onMouseDown={(e) => e.stopPropagation()} onKeyDown={handleKeyDown}>
        {mode === 'add' && (
          <div className="tv-modal-titlebar">
            <span className="tv-modal-titletext">添加代码到自选行情</span>
            <span className="tv-modal-titlesub">点击条目或 + 号可连续添加 / 移除，按 Esc 完成</span>
          </div>
        )}
        <div className="tv-modal-head">
          <Search size={18} style={{ color: 'var(--text-secondary)' }} />
          <input
            ref={inputRef}
            className="tv-modal-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              mode === 'add'
                ? '输入任意美股或加密货币代码添加到自选（如 AAPL、PLTR、BTC、SOL）...'
                : '搜索任意美股或加密货币（如 NVDA、PLTR、BTC、ETH）...'
            }
          />
          <button className="tv-btn tv-btn-icon" onClick={onClose} title="关闭 (Esc)">
            <X size={16} />
          </button>
        </div>

        <div className="tv-modal-tabs">
          <button
            className={`tv-modal-tab ${tab === 'all' ? 'active' : ''}`}
            onClick={() => setTab('all')}
          >
            全部市场
          </button>
          <button
            className={`tv-modal-tab ${tab === 'us' ? 'active' : ''}`}
            onClick={() => setTab('us')}
          >
            美股（US）
          </button>
          <button
            className={`tv-modal-tab ${tab === 'tokenized' ? 'active' : ''}`}
            onClick={() => setTab('tokenized')}
          >
            美股代币 (USDT)
          </button>
          <button
            className={`tv-modal-tab ${tab === 'crypto' ? 'active' : ''}`}
            onClick={() => setTab('crypto')}
          >
            加密货币（Crypto）
          </button>
        </div>

        <div className="tv-modal-list">
          {items.map((item, idx) => {
            const t = tickers[item.symbol];
            const up = (t?.changePercent24h ?? 0) >= 0;
            const isActive = item.symbol === activeSymbol && item.market === activeMarket;
            const inWatchlist = watchlistKeys.has(`${item.market}:${item.symbol}`);
            return (
              <div
                key={`${item.market}_${item.symbol}`}
                className={`tv-modal-item ${idx === selectedIdx || isActive ? 'active' : ''}`}
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={() => {
                  if (mode === 'add') {
                    onToggleWatchlist(item.symbol, item.market);
                  } else {
                    onSelect(item.symbol, item.market);
                    onClose();
                  }
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      fontWeight: 700,
                      fontSize: 13.5,
                      color: 'var(--text-bright)',
                    }}
                  >
                    <span>{item.displayCode}</span>
                    <span className={`tv-badge-market mini ${item.market}`}>
                      {item.market === 'us' ? '美股' : '加密'}
                    </span>
                  </span>
                  <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    {item.name} · {item.exchange}
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  {t && (
                    <div
                      className="tabular-nums"
                      style={{ display: 'flex', alignItems: 'center', gap: 10 }}
                    >
                      <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                        {item.market === 'us' ? '$' : ''}
                        {formatPrice(t.price, item.pricePrecision)}
                      </span>
                      <span className={`tv-wl-chg ${up ? 'bg-up' : 'bg-down'}`}>
                        {up ? '+' : ''}
                        {t.changePercent24h.toFixed(2)}%
                      </span>
                    </div>
                  )}

                  <button
                    className={`tv-modal-wl-btn ${inWatchlist ? 'added' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleWatchlist(item.symbol, item.market);
                    }}
                    title={inWatchlist ? '已在自选（点击移除）' : '添加到自选行情'}
                  >
                    {inWatchlist ? <Check size={14} /> : <Plus size={14} />}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
