import React, { useEffect, useState } from 'react';
import { PriceScaleMode } from '../types/market';

interface BottomBarProps {
  priceScaleMode: PriceScaleMode;
  autoScale: boolean;
  onSelectRange: (bars: number | 'all') => void;
  onPriceScaleModeChange: (mode: PriceScaleMode) => void;
  onToggleAutoScale: () => void;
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
  onSelectRange,
  onPriceScaleModeChange,
  onToggleAutoScale,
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
