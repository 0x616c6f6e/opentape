import React from 'react';
import {
  Crosshair,
  Magnet,
  Minus,
  Ruler,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { DrawingTool } from '../types/market';

interface LeftToolbarProps {
  activeTool: DrawingTool;
  magnetMode: boolean;
  drawingCount: number;
  onSelectTool: (tool: DrawingTool) => void;
  onToggleMagnet: () => void;
  onClearDrawings: () => void;
}

export const LeftToolbar: React.FC<LeftToolbarProps> = ({
  activeTool,
  magnetMode,
  drawingCount,
  onSelectTool,
  onToggleMagnet,
  onClearDrawings,
}) => {
  return (
    <aside className="tv-leftbar" aria-label="画线工具栏">
      <button
        className={`tv-tool-btn ${activeTool === 'crosshair' ? 'active' : ''}`}
        onClick={() => onSelectTool('crosshair')}
        title="十字光标 / 拖拽缩放 (Esc)"
      >
        <Crosshair size={20} />
      </button>

      <button
        className={`tv-tool-btn ${activeTool === 'trendline' ? 'active' : ''}`}
        onClick={() => onSelectTool('trendline')}
        title="趋势线（点击两点绘制）"
      >
        <TrendingUp size={20} />
      </button>

      <button
        className={`tv-tool-btn ${activeTool === 'hline' ? 'active' : ''}`}
        onClick={() => onSelectTool('hline')}
        title="水平支撑/阻力线（点击价格位添加）"
      >
        <Minus size={20} />
      </button>

      <button
        className={`tv-tool-btn ${activeTool === 'measure' ? 'active' : ''}`}
        onClick={() => onSelectTool('measure')}
        title="涨跌幅测距尺（点击两点测量）"
      >
        <Ruler size={20} />
      </button>

      <div className="tv-divider-h" />

      <button
        className={`tv-tool-btn ${magnetMode ? 'active' : ''}`}
        onClick={onToggleMagnet}
        title={magnetMode ? '磁铁吸附：已开启（自动吸附 K 线高低价）' : '磁铁吸附：已关闭'}
      >
        <Magnet size={19} />
      </button>

      <button
        className="tv-tool-btn"
        onClick={onClearDrawings}
        disabled={drawingCount === 0}
        style={{ opacity: drawingCount === 0 ? 0.35 : 1 }}
        title={`清除全部画线 (${drawingCount})`}
      >
        <Trash2 size={19} />
        {drawingCount > 0 && <span className="tv-tool-badge">{drawingCount}</span>}
      </button>
    </aside>
  );
};
