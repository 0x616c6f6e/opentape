import React, { useEffect, useState } from 'react';
import { Activity, Flame, Link2, Radar, Server, Wallet } from 'lucide-react';
import { PriceScaleMode } from '../types/market';
import { QuantDrawerTab } from './QuantLabDrawer';

interface BottomBarProps {
  priceScaleMode: PriceScaleMode;
  autoScale: boolean;
  quantOpen: boolean;
  quantTab: QuantDrawerTab;
  paperPositionCount: number;
  activeDaemonTaskCount: number;
  onSelectRange: (bars: number | 'all') => void;
  onPriceScaleModeChange: (mode: PriceScaleMode) => void;
  onToggleAutoScale: () => void;
  onToggleQuantTab: (tab: QuantDrawerTab) => void;
}

const RANGE_PRESETS: { label: string; bars: number | 'all'; title: string }[] = [
  { label: '50根', bars: 50, title: '查看最近 50 根 K 线' },
  { label: '120根', bars: 120, title: '查看最近 120 根 K 线' },
  { label: '240根', bars: 240, title: '查看最近 240 根 K 线' },
  { label: '全部', bars: 'all', title: '适配全部已加载 K 线' },
];

export const BottomBar: React.FC<BottomBarProps> = ({
  priceScaleMode,
  autoScale,
  quantOpen,
  quantTab,
  paperPositionCount,
  activeDaemonTaskCount,
  onSelectRange,
  onPriceScaleModeChange,
  onToggleAutoScale,
  onToggleQuantTab,
}) => {
  const [clock, setClock] = useState<string>('');

  useEffect(() => {
    const formatNow = () => {
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const offsetHours = -d.getTimezoneOffset() / 60;
      const sign = offsetHours >= 0 ? '+' : '';
      return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} (UTC${sign}${offsetHours})`;
    };
    setClock(formatNow());
    const id = window.setInterval(() => setClock(formatNow()), 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <footer className="tv-bottombar">
      <div className="tv-bottom-group">
        {RANGE_PRESETS.map((preset) => (
          <button
            key={preset.label}
            className="tv-range-btn"
            onClick={() => onSelectRange(preset.bars)}
            title={preset.title}
          >
            {preset.label}
          </button>
        ))}
        <div className="tv-divider-v" style={{ height: 14, margin: '0 4px' }} />
        <button
          className={`tv-range-btn tv-quant-trigger ${
            quantOpen && quantTab === 'backtest' ? 'active' : ''
          }`}
          onClick={() => onToggleQuantTab('backtest')}
          title="打开 / 收起可视化策略回测器"
        >
          <Activity size={12} />
          <span>策略回测</span>
        </button>
        <button
          className={`tv-range-btn tv-quant-trigger ${
            quantOpen && quantTab === 'paper' ? 'active' : ''
          }`}
          onClick={() => onToggleQuantTab('paper')}
          title="打开 / 收起模拟盘 (Paper Trading)"
        >
          <Wallet size={12} />
          <span>模拟盘</span>
          {paperPositionCount > 0 && (
            <span className="tv-quant-pos-count">{paperPositionCount}</span>
          )}
        </button>
        <button
          className={`tv-range-btn tv-quant-trigger ${
            quantOpen && quantTab === 'daemon' ? 'active' : ''
          }`}
          onClick={() => onToggleQuantTab('daemon')}
          title="打开 / 收起服务端 7×24 后台策略监控与 Webhook 引擎"
        >
          <Server size={12} />
          <span>7×24 后台</span>
          {activeDaemonTaskCount > 0 && (
            <span className="tv-dot live" style={{ width: 6, height: 6 }} />
          )}
        </button>
        <button
          className={`tv-range-btn tv-quant-trigger ${
            quantOpen && quantTab === 'scanner' ? 'active' : ''
          }`}
          onClick={() => onToggleQuantTab('scanner')}
          title="打开 / 收起加密衍生品雷达（资金费率、基差、OI 异动与宏观结构）"
        >
          <Radar size={12} />
          <span>加密雷达</span>
        </button>
        <button
          className={`tv-range-btn tv-quant-trigger ${
            quantOpen && quantTab === 'meme' ? 'active' : ''
          }`}
          onClick={() => onToggleQuantTab('meme')}
          title="打开 / 收起链上打金狗雷达（Solana/BSC/Base/ETH 实时热盘 + 貔貅安全体检 + AI 研判）"
        >
          <Flame size={12} style={{ color: '#f59e0b' }} />
          <span>打金狗</span>
        </button>
        <button
          className={`tv-range-btn tv-quant-trigger ${
            quantOpen && quantTab === 'exchange' ? 'active' : ''
          }`}
          onClick={() => onToggleQuantTab('exchange')}
          title="打开 / 收起交易所实盘/测试网桥接（Binance / Bybit / OKX / Gate）"
        >
          <Link2 size={12} />
          <span>实盘桥接</span>
        </button>
      </div>

      <div className="tv-bottom-group">
        <span className="tv-clock tabular-nums">{clock}</span>
        <div className="tv-divider-v" style={{ height: 14 }} />
        <button
          className={`tv-range-btn ${priceScaleMode === 'percent' ? 'active' : ''}`}
          onClick={() =>
            onPriceScaleModeChange(priceScaleMode === 'percent' ? 'normal' : 'percent')
          }
          title="百分比坐标"
        >
          %
        </button>
        <button
          className={`tv-range-btn ${priceScaleMode === 'log' ? 'active' : ''}`}
          onClick={() => onPriceScaleModeChange(priceScaleMode === 'log' ? 'normal' : 'log')}
          title="对数坐标"
        >
          log
        </button>
        <button
          className={`tv-range-btn ${autoScale ? 'active' : ''}`}
          onClick={onToggleAutoScale}
          title="自动缩放纵轴"
        >
          自动
        </button>
      </div>
    </footer>
  );
};
