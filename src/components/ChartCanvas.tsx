import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ColorType,
  createChart,
  CrosshairMode,
  IChartApi,
  IPriceLine,
  ISeriesApi,
  LineStyle,
  PriceScaleMode as LWPriceScaleMode,
  SeriesMarker,
  SeriesType,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';
import {
  Candle,
  ChartType,
  ConnectionStatus,
  DrawingItem,
  DrawingPoint,
  DrawingTool,
  formatPrice,
  formatVolume,
  getSymbolInfo,
  getTimeframeSeconds,
  IndicatorConfig,
  MarketType,
  PriceAlert,
  PriceScaleMode,
  ThemeMode,
  Timeframe,
} from '../types/market';
import { ColorScheme } from '../types/settings';
import {
  calculateBollingerBands,
  calculateEMA,
  calculateSMA,
  LinePoint,
} from '../services/indicators';
import { ChartSignalMarker } from '../services/quantEngine';

export interface ChartPositionLine {
  price: number;
  title: string;
  color: string;
  dashed?: boolean;
}

export interface ChartCanvasHandle {
  updateRealtimeCandle: (candle: Candle) => void;
  fitContent: () => void;
  setVisibleBars: (bars: number | 'all') => void;
  downloadScreenshot: () => void;
}

export interface ChartContextMenuPayload {
  clientX: number;
  clientY: number;
  price: number | null;
  time: number | null;
}

interface ChartCanvasProps {
  market: MarketType;
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  loading: boolean;
  errorMessage: string | null;
  chartType: ChartType;
  indicators: IndicatorConfig;
  theme: ThemeMode;
  colorScheme: ColorScheme;
  showGrid: boolean;
  showPriceLine: boolean;
  crosshairMagnet: boolean;
  priceScaleMode: PriceScaleMode;
  autoScale: boolean;
  connectionStatus: ConnectionStatus;
  activeTool: DrawingTool;
  magnetMode: boolean;
  drawings: DrawingItem[];
  alerts: PriceAlert[];
  strategyMarkers?: ChartSignalMarker[];
  positionLines?: ChartPositionLine[];
  onAddDrawing: (item: DrawingItem) => void;
  onToolComplete: () => void;
  onChartContextMenu: (payload: ChartContextMenuPayload) => void;
  onRetry: () => void;
}

interface LegendState {
  candle: Candle | null;
  ma7?: number;
  ma25?: number;
  ma99?: number;
  ema20?: number;
  bollUpper?: number;
  bollMid?: number;
  bollLower?: number;
}

function getThemeColors(theme: ThemeMode, colorScheme: ColorScheme) {
  const isRedUp = colorScheme === 'red-up';
  if (theme === 'light') {
    const green = '#089981';
    const red = '#f23645';
    const greenVol = 'rgba(8, 153, 129, 0.34)';
    const redVol = 'rgba(242, 54, 69, 0.34)';
    return {
      bg: '#ffffff',
      text: '#6a6d78',
      grid: '#f0f3fa',
      border: '#e0e3eb',
      crosshair: '#9598a1',
      crosshairLabelBg: '#131722',
      up: isRedUp ? red : green,
      down: isRedUp ? green : red,
      upVol: isRedUp ? redVol : greenVol,
      downVol: isRedUp ? greenVol : redVol,
    };
  }
  const green = '#26a69a';
  const red = '#ef5350';
  const greenVol = 'rgba(38, 166, 154, 0.36)';
  const redVol = 'rgba(239, 83, 80, 0.36)';
  return {
    bg: '#131722',
    text: '#787b86',
    grid: 'rgba(42, 46, 57, 0.55)',
    border: '#2a2e39',
    crosshair: '#758696',
    crosshairLabelBg: '#2962ff',
    up: isRedUp ? red : green,
    down: isRedUp ? green : red,
    upVol: isRedUp ? redVol : greenVol,
    downVol: isRedUp ? greenVol : redVol,
  };
}

export const ChartCanvas = forwardRef<ChartCanvasHandle, ChartCanvasProps>(
  (
    {
      market,
      symbol,
      timeframe,
      candles,
      loading,
      errorMessage,
      chartType,
      indicators,
      theme,
      colorScheme,
      showGrid,
      showPriceLine,
      crosshairMagnet,
      priceScaleMode,
      autoScale,
      connectionStatus,
      activeTool,
      magnetMode,
      drawings,
      alerts,
      strategyMarkers,
      positionLines,
      onAddDrawing,
      onToolComplete,
      onChartContextMenu,
      onRetry,
    },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const chartRef = useRef<IChartApi | null>(null);
    const mainSeriesRef = useRef<ISeriesApi<SeriesType> | null>(null);
    const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
    const indicatorSeriesRef = useRef<{
      ma7?: ISeriesApi<'Line'>;
      ma25?: ISeriesApi<'Line'>;
      ma99?: ISeriesApi<'Line'>;
      ema20?: ISeriesApi<'Line'>;
      bollUpper?: ISeriesApi<'Line'>;
      bollMid?: ISeriesApi<'Line'>;
      bollLower?: ISeriesApi<'Line'>;
    }>({});

    const priceLinesRef = useRef<IPriceLine[]>([]);
    const alertLinesRef = useRef<IPriceLine[]>([]);
    const positionLinesRef = useRef<IPriceLine[]>([]);
    const candlesRef = useRef<Candle[]>([]);
    const candleMapRef = useRef<Map<number, Candle>>(new Map());
    const indicatorMapsRef = useRef<{
      ma7: Map<number, number>;
      ma25: Map<number, number>;
      ma99: Map<number, number>;
      ema20: Map<number, number>;
      bollUpper: Map<number, number>;
      bollMid: Map<number, number>;
      bollLower: Map<number, number>;
    }>({
      ma7: new Map(),
      ma25: new Map(),
      ma99: new Map(),
      ema20: new Map(),
      bollUpper: new Map(),
      bollMid: new Map(),
      bollLower: new Map(),
    });
    const isHoveringRef = useRef(false);

    const [legend, setLegend] = useState<LegendState>({ candle: null });
    const [overlayTick, setOverlayTick] = useState(0);
    const [draftStart, setDraftStart] = useState<DrawingPoint | null>(null);
    const [draftHover, setDraftHover] = useState<DrawingPoint | null>(null);

    const info = useMemo(() => getSymbolInfo(symbol, market), [symbol, market]);
    const colors = useMemo(() => getThemeColors(theme, colorScheme), [theme, colorScheme]);

    const buildLegendForTime = useCallback((time: number | null): LegendState => {
      const list = candlesRef.current;
      if (list.length === 0) return { candle: null };
      const c = (time != null ? candleMapRef.current.get(time) : undefined) ?? list[list.length - 1];
      const t = c.time;
      const maps = indicatorMapsRef.current;
      return {
        candle: c,
        ma7: maps.ma7.get(t),
        ma25: maps.ma25.get(t),
        ma99: maps.ma99.get(t),
        ema20: maps.ema20.get(t),
        bollUpper: maps.bollUpper.get(t),
        bollMid: maps.bollMid.get(t),
        bollLower: maps.bollLower.get(t),
      };
    }, []);

    // Cancel draft drawing when tool changes or Esc pressed
    useEffect(() => {
      setDraftStart(null);
      setDraftHover(null);
    }, [activeTool, symbol, timeframe]);

    useEffect(() => {
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setDraftStart(null);
          setDraftHover(null);
          if (activeTool !== 'crosshair') {
            onToolComplete();
          }
        }
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [activeTool, onToolComplete]);

    // Initialize chart instance once
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;

      const chart = createChart(el, {
        width: el.clientWidth,
        height: el.clientHeight,
        layout: {
          background: { type: ColorType.Solid, color: colors.bg },
          textColor: colors.text,
          fontSize: 11.5,
          fontFamily: "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, sans-serif",
        },
        grid: {
          vertLines: { color: colors.grid },
          horzLines: { color: colors.grid },
        },
        crosshair: {
          mode: CrosshairMode.Normal,
          vertLine: {
            color: colors.crosshair,
            width: 1,
            style: LineStyle.Dashed,
            labelBackgroundColor: colors.crosshairLabelBg,
          },
          horzLine: {
            color: colors.crosshair,
            width: 1,
            style: LineStyle.Dashed,
            labelBackgroundColor: colors.crosshairLabelBg,
          },
        },
        rightPriceScale: {
          borderColor: colors.border,
          scaleMargins: { top: 0.08, bottom: 0.24 },
          autoScale: true,
        },
        timeScale: {
          borderColor: colors.border,
          timeVisible: true,
          secondsVisible: false,
          rightOffset: 8,
          barSpacing: 8,
          minBarSpacing: 2,
        },
        handleScroll: {
          mouseWheel: true,
          pressedMouseMove: true,
          horzTouchDrag: true,
          vertTouchDrag: true,
        },
        handleScale: {
          axisPressedMouseMove: true,
          mouseWheel: true,
          pinch: true,
        },
      });

      chartRef.current = chart;

      // Volume series
      const volSeries = chart.addHistogramSeries({
        priceFormat: { type: 'volume' },
        priceScaleId: '',
        lastValueVisible: false,
        priceLineVisible: false,
      });
      chart.priceScale('').applyOptions({
        scaleMargins: { top: 0.8, bottom: 0 },
      });
      volumeSeriesRef.current = volSeries;

      // Indicator line series
      const makeLine = (color: string, style: LineStyle = LineStyle.Solid) =>
        chart.addLineSeries({
          color,
          lineWidth: 1,
          lineStyle: style,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });

      indicatorSeriesRef.current = {
        ma7: makeLine('#f59e0b'),
        ma25: makeLine('#ec4899'),
        ma99: makeLine('#8b5cf6'),
        ema20: makeLine('#06b6d4'),
        bollUpper: makeLine('#3b82f6', LineStyle.Dashed),
        bollMid: makeLine('#60a5fa'),
        bollLower: makeLine('#3b82f6', LineStyle.Dashed),
      };

      const onCrosshair = (param: { time?: unknown }) => {
        if (!param.time || typeof param.time !== 'number') {
          isHoveringRef.current = false;
          setLegend(buildLegendForTime(null));
        } else {
          isHoveringRef.current = true;
          setLegend(buildLegendForTime(param.time));
        }
      };
      chart.subscribeCrosshairMove(onCrosshair);

      const onRangeChange = () => {
        setOverlayTick((t) => t + 1);
      };
      chart.timeScale().subscribeVisibleLogicalRangeChange(onRangeChange);

      const resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const { width, height } = entry.contentRect;
          if (width > 0 && height > 0) {
            chart.applyOptions({ width, height });
            setOverlayTick((t) => t + 1);
          }
        }
      });
      resizeObserver.observe(el);

      return () => {
        resizeObserver.disconnect();
        chart.unsubscribeCrosshairMove(onCrosshair);
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRangeChange);
        chart.remove();
        chartRef.current = null;
        mainSeriesRef.current = null;
        volumeSeriesRef.current = null;
        indicatorSeriesRef.current = {};
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Apply theme, grid, and crosshair mode updates
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      chart.applyOptions({
        layout: {
          background: { type: ColorType.Solid, color: colors.bg },
          textColor: colors.text,
        },
        grid: {
          vertLines: { color: colors.grid, visible: showGrid },
          horzLines: { color: colors.grid, visible: showGrid },
        },
        crosshair: {
          mode: crosshairMagnet ? CrosshairMode.Magnet : CrosshairMode.Normal,
          vertLine: {
            color: colors.crosshair,
            labelBackgroundColor: colors.crosshairLabelBg,
          },
          horzLine: {
            color: colors.crosshair,
            labelBackgroundColor: colors.crosshairLabelBg,
          },
        },
        rightPriceScale: { borderColor: colors.border },
        timeScale: { borderColor: colors.border },
      });
    }, [colors, showGrid, crosshairMagnet]);

    // Apply price scale options
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      const modeMap: Record<PriceScaleMode, LWPriceScaleMode> = {
        normal: LWPriceScaleMode.Normal,
        log: LWPriceScaleMode.Logarithmic,
        percent: LWPriceScaleMode.Percentage,
      };
      chart.priceScale('right').applyOptions({
        mode: modeMap[priceScaleMode],
        autoScale,
      });
      setOverlayTick((t) => t + 1);
    }, [priceScaleMode, autoScale]);

    // Apply timeframe seconds/time visibility
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      chart.timeScale().applyOptions({
        timeVisible: timeframe !== '1d' && timeframe !== '1w',
        secondsVisible: false,
      });
    }, [timeframe]);

    // Helper to populate indicator series & lookup maps
    const syncIndicators = useCallback(
      (list: Candle[]) => {
        const ind = indicatorSeriesRef.current;
        const maps = indicatorMapsRef.current;

        const setLineData = (
          series: ISeriesApi<'Line'> | undefined,
          enabled: boolean,
          points: LinePoint[],
          map: Map<number, number>
        ) => {
          map.clear();
          if (!series) return;
          if (!enabled || points.length === 0) {
            series.setData([]);
            return;
          }
          for (const p of points) map.set(p.time, p.value);
          series.setData(
            points.map((p) => ({ time: p.time as UTCTimestamp, value: p.value }))
          );
        };

        setLineData(ind.ma7, indicators.ma7, indicators.ma7 ? calculateSMA(list, 7) : [], maps.ma7);
        setLineData(ind.ma25, indicators.ma25, indicators.ma25 ? calculateSMA(list, 25) : [], maps.ma25);
        setLineData(ind.ma99, indicators.ma99, indicators.ma99 ? calculateSMA(list, 99) : [], maps.ma99);
        setLineData(ind.ema20, indicators.ema20, indicators.ema20 ? calculateEMA(list, 20) : [], maps.ema20);

        if (indicators.boll) {
          const boll = calculateBollingerBands(list, 20, 2);
          setLineData(ind.bollUpper, true, boll.upper, maps.bollUpper);
          setLineData(ind.bollMid, true, boll.middle, maps.bollMid);
          setLineData(ind.bollLower, true, boll.lower, maps.bollLower);
        } else {
          setLineData(ind.bollUpper, false, [], maps.bollUpper);
          setLineData(ind.bollMid, false, [], maps.bollMid);
          setLineData(ind.bollLower, false, [], maps.bollLower);
        }
      },
      [indicators]
    );

    // Recreate main price series when chartType, theme, or precision changes
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;

      if (mainSeriesRef.current) {
        chart.removeSeries(mainSeriesRef.current);
        mainSeriesRef.current = null;
        priceLinesRef.current = [];
        alertLinesRef.current = [];
        positionLinesRef.current = [];
      }

      const minMove = Math.pow(10, -info.pricePrecision);
      const priceFormat = {
        type: 'price' as const,
        precision: info.pricePrecision,
        minMove,
      };

      let series: ISeriesApi<SeriesType>;
      if (chartType === 'candlestick') {
        series = chart.addCandlestickSeries({
          upColor: colors.up,
          downColor: colors.down,
          borderUpColor: colors.up,
          borderDownColor: colors.down,
          wickUpColor: colors.up,
          wickDownColor: colors.down,
          priceLineVisible: showPriceLine,
          priceFormat,
        });
      } else if (chartType === 'hollow') {
        series = chart.addCandlestickSeries({
          upColor: 'transparent',
          downColor: colors.down,
          borderUpColor: colors.up,
          borderDownColor: colors.down,
          wickUpColor: colors.up,
          wickDownColor: colors.down,
          priceLineVisible: showPriceLine,
          priceFormat,
        });
      } else if (chartType === 'line') {
        series = chart.addLineSeries({
          color: '#2962ff',
          lineWidth: 2,
          priceLineVisible: showPriceLine,
          priceFormat,
        });
      } else {
        series = chart.addAreaSeries({
          lineColor: '#2962ff',
          topColor: 'rgba(41, 98, 255, 0.32)',
          bottomColor: 'rgba(41, 98, 255, 0.02)',
          lineWidth: 2,
          priceLineVisible: showPriceLine,
          priceFormat,
        });
      }

      mainSeriesRef.current = series;

      // Immediately hydrate with current candles if present
      if (candlesRef.current.length > 0) {
        if (chartType === 'candlestick' || chartType === 'hollow') {
          (series as ISeriesApi<'Candlestick'>).setData(
            candlesRef.current.map((c) => ({
              time: c.time as UTCTimestamp,
              open: c.open,
              high: c.high,
              low: c.low,
              close: c.close,
            }))
          );
        } else {
          (series as ISeriesApi<'Line'>).setData(
            candlesRef.current.map((c) => ({
              time: c.time as UTCTimestamp,
              value: c.close,
            }))
          );
        }
      }
      setOverlayTick((t) => t + 1);
    }, [chartType, colors, info.pricePrecision, showPriceLine]);

    // Set dataset when historical candles load
    useEffect(() => {
      candlesRef.current = candles;
      candleMapRef.current.clear();
      for (const c of candles) candleMapRef.current.set(c.time, c);

      const main = mainSeriesRef.current;
      const vol = volumeSeriesRef.current;
      const chart = chartRef.current;
      if (!main || !vol || !chart) return;

      if (candles.length === 0) {
        setLegend({ candle: null });
        return;
      }

      if (chartType === 'candlestick' || chartType === 'hollow') {
        (main as ISeriesApi<'Candlestick'>).setData(
          candles.map((c) => ({
            time: c.time as UTCTimestamp,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
          }))
        );
      } else {
        (main as ISeriesApi<'Line'>).setData(
          candles.map((c) => ({
            time: c.time as UTCTimestamp,
            value: c.close,
          }))
        );
      }

      vol.setData(
        candles.map((c) => ({
          time: c.time as UTCTimestamp,
          value: c.volume,
          color: c.close >= c.open ? colors.upVol : colors.downVol,
        }))
      );
      vol.applyOptions({ visible: indicators.volume });

      syncIndicators(candles);

      // Show last ~115 bars with crisp TradingView spacing
      const total = candles.length;
      if (total > 115) {
        chart.timeScale().setVisibleLogicalRange({
          from: total - 115,
          to: total + 6,
        });
      } else {
        chart.timeScale().fitContent();
      }

      setLegend(buildLegendForTime(null));
      setOverlayTick((t) => t + 1);
    }, [candles, chartType, colors.downVol, colors.upVol, indicators.volume, syncIndicators, buildLegendForTime]);

    // Toggle volume & indicator series dynamically without resetting zoom
    useEffect(() => {
      if (volumeSeriesRef.current) {
        volumeSeriesRef.current.applyOptions({ visible: indicators.volume });
      }
      if (candlesRef.current.length > 0) {
        syncIndicators(candlesRef.current);
        if (!isHoveringRef.current) {
          setLegend(buildLegendForTime(null));
        }
      }
    }, [indicators, syncIndicators, buildLegendForTime]);

    // Sync horizontal price lines on mainSeries
    useEffect(() => {
      const main = mainSeriesRef.current;
      if (!main) return;

      for (const pl of priceLinesRef.current) {
        try {
          main.removePriceLine(pl);
        } catch {
          // ignore
        }
      }
      priceLinesRef.current = [];

      for (const item of drawings) {
        if (item.type === 'hline') {
          const pl = main.createPriceLine({
            price: item.price,
            color: item.color,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: '支撑/阻力',
          });
          priceLinesRef.current.push(pl);
        }
      }
      setOverlayTick((t) => t + 1);
    }, [drawings, chartType, colors, info.pricePrecision, showPriceLine]);

    // Sync active price alert lines on mainSeries
    useEffect(() => {
      const main = mainSeriesRef.current;
      if (!main) return;

      for (const pl of alertLinesRef.current) {
        try {
          main.removePriceLine(pl);
        } catch {
          // ignore
        }
      }
      alertLinesRef.current = [];

      for (const alert of alerts) {
        if (alert.triggered) continue;
        const pl = main.createPriceLine({
          price: alert.price,
          color: '#f59e0b',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: alert.direction === 'above' ? '🔔 突破预警' : '🔔 跌破预警',
        });
        alertLinesRef.current.push(pl);
      }
    }, [alerts, chartType, colors, info.pricePrecision, showPriceLine]);

    // Sync Paper Trading position lines (Entry, TP, SL) on mainSeries
    useEffect(() => {
      const main = mainSeriesRef.current;
      if (!main) return;

      for (const pl of positionLinesRef.current) {
        try {
          main.removePriceLine(pl);
        } catch {
          // ignore
        }
      }
      positionLinesRef.current = [];

      for (const line of positionLines ?? []) {
        if (!Number.isFinite(line.price) || line.price <= 0) continue;
        const pl = main.createPriceLine({
          price: line.price,
          color: line.color,
          lineWidth: line.dashed ? 1 : 2,
          lineStyle: line.dashed ? LineStyle.Dashed : LineStyle.Solid,
          axisLabelVisible: true,
          title: line.title,
        });
        positionLinesRef.current.push(pl);
      }
    }, [positionLines, chartType, colors, info.pricePrecision, showPriceLine]);

    // Sync Quant Strategy backtest Buy/Sell signal markers on mainSeries
    useEffect(() => {
      const main = mainSeriesRef.current;
      if (!main) return;
      if (!strategyMarkers || strategyMarkers.length === 0 || candles.length === 0) {
        main.setMarkers([]);
        return;
      }
      const mapped: SeriesMarker<Time>[] = strategyMarkers.map((m) => ({
        time: m.time as UTCTimestamp,
        position: m.position,
        shape: m.shape,
        color: m.color,
        text: m.text,
      }));
      main.setMarkers(mapped);
    }, [strategyMarkers, candles, chartType, colors, info.pricePrecision, showPriceLine]);

    // Imperative handle for smooth real-time ticks & toolbar actions
    useImperativeHandle(
      ref,
      () => ({
        updateRealtimeCandle: (candle: Candle) => {
          const list = candlesRef.current;
          if (list.length === 0) return;

          const last = list[list.length - 1];
          if (candle.time < last.time) return;

          if (candle.time === last.time) {
            list[list.length - 1] = candle;
          } else {
            list.push(candle);
          }
          candleMapRef.current.set(candle.time, candle);

          const main = mainSeriesRef.current;
          const vol = volumeSeriesRef.current;

          if (main) {
            if (chartType === 'candlestick' || chartType === 'hollow') {
              (main as ISeriesApi<'Candlestick'>).update({
                time: candle.time as UTCTimestamp,
                open: candle.open,
                high: candle.high,
                low: candle.low,
                close: candle.close,
              });
            } else {
              (main as ISeriesApi<'Line'>).update({
                time: candle.time as UTCTimestamp,
                value: candle.close,
              });
            }
          }

          if (vol) {
            vol.update({
              time: candle.time as UTCTimestamp,
              value: candle.volume,
              color: candle.close >= candle.open ? colors.upVol : colors.downVol,
            });
          }

          // Update tail of active indicators cheaply
          const ind = indicatorSeriesRef.current;
          const maps = indicatorMapsRef.current;
          const updateTailSMA = (
            series: ISeriesApi<'Line'> | undefined,
            enabled: boolean,
            period: number,
            map: Map<number, number>
          ) => {
            if (!series || !enabled || list.length < period) return;
            let sum = 0;
            for (let i = list.length - period; i < list.length; i++) sum += list[i].close;
            const val = sum / period;
            map.set(candle.time, val);
            series.update({ time: candle.time as UTCTimestamp, value: val });
          };

          updateTailSMA(ind.ma7, indicators.ma7, 7, maps.ma7);
          updateTailSMA(ind.ma25, indicators.ma25, 25, maps.ma25);
          updateTailSMA(ind.ma99, indicators.ma99, 99, maps.ma99);

          if (indicators.ema20 && ind.ema20 && list.length >= 20) {
            const pts = calculateEMA(list.slice(-80), 20);
            const pt = pts[pts.length - 1];
            if (pt) {
              maps.ema20.set(pt.time, pt.value);
              ind.ema20.update({ time: pt.time as UTCTimestamp, value: pt.value });
            }
          }

          if (indicators.boll && list.length >= 20) {
            let sum = 0;
            for (let i = list.length - 20; i < list.length; i++) sum += list[i].close;
            const mean = sum / 20;
            let sq = 0;
            for (let i = list.length - 20; i < list.length; i++) {
              const d = list[i].close - mean;
              sq += d * d;
            }
            const std = Math.sqrt(sq / 20);
            maps.bollUpper.set(candle.time, mean + 2 * std);
            maps.bollMid.set(candle.time, mean);
            maps.bollLower.set(candle.time, mean - 2 * std);
            ind.bollUpper?.update({ time: candle.time as UTCTimestamp, value: mean + 2 * std });
            ind.bollMid?.update({ time: candle.time as UTCTimestamp, value: mean });
            ind.bollLower?.update({ time: candle.time as UTCTimestamp, value: mean - 2 * std });
          }

          if (!isHoveringRef.current) {
            setLegend(buildLegendForTime(null));
          }
        },
        fitContent: () => {
          chartRef.current?.timeScale().fitContent();
          setOverlayTick((t) => t + 1);
        },
        setVisibleBars: (bars: number | 'all') => {
          const chart = chartRef.current;
          if (!chart) return;
          if (bars === 'all') {
            chart.timeScale().fitContent();
          } else {
            const total = candlesRef.current.length;
            chart.timeScale().setVisibleLogicalRange({
              from: Math.max(0, total - bars),
              to: total + 5,
            });
          }
          setOverlayTick((t) => t + 1);
        },
        downloadScreenshot: () => {
          const chart = chartRef.current;
          if (!chart) return;
          const canvas = chart.takeScreenshot();
          const link = document.createElement('a');
          link.download = `ChartPulse_${symbol}_${timeframe}_${Date.now()}.png`;
          link.href = canvas.toDataURL('image/png');
          link.click();
        },
      }),
      [
        buildLegendForTime,
        chartType,
        colors.downVol,
        colors.upVol,
        indicators.boll,
        indicators.ema20,
        indicators.ma25,
        indicators.ma7,
        indicators.ma99,
        symbol,
        timeframe,
      ]
    );

    // Coordinate helpers for drawing tools
    const clientToChartPoint = useCallback(
      (e: React.MouseEvent): DrawingPoint | null => {
        const chart = chartRef.current;
        const main = mainSeriesRef.current;
        const el = containerRef.current;
        if (!chart || !main || !el) return null;

        const rect = el.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;

        const rawPrice = main.coordinateToPrice(y);
        if (rawPrice === null) return null;

        let timeVal = chart.timeScale().coordinateToTime(x) as number | null;
        if (timeVal === null) {
          // Estimate timestamp from logical index when hovering in rightOffset area
          const logical = chart.timeScale().coordinateToLogical(x);
          const list = candlesRef.current;
          if (logical !== null && list.length > 0) {
            const idx = Math.round(logical);
            const clamped = Math.max(0, Math.min(list.length - 1, idx));
            const step = getTimeframeSeconds(timeframe);
            timeVal = list[clamped].time + (idx - clamped) * step;
          }
        }
        if (timeVal === null) return null;

        let finalPrice = Number(rawPrice);
        if (magnetMode) {
          const c = candleMapRef.current.get(timeVal);
          if (c) {
            const candidates = [c.open, c.high, c.low, c.close];
            let best = candidates[0];
            let bestDist = Math.abs(finalPrice - best);
            for (const cand of candidates) {
              const dist = Math.abs(finalPrice - cand);
              if (dist < bestDist) {
                best = cand;
                bestDist = dist;
              }
            }
            finalPrice = best;
          }
        }

        return { time: timeVal, price: finalPrice };
      },
      [magnetMode, timeframe]
    );

    const pointToPixel = useCallback((pt: DrawingPoint): { x: number; y: number } | null => {
      const chart = chartRef.current;
      const main = mainSeriesRef.current;
      if (!chart || !main) return null;

      let x = chart.timeScale().timeToCoordinate(pt.time as UTCTimestamp);
      if (x === null && candlesRef.current.length > 1) {
        // Interpolate x for points in future rightOffset
        const list = candlesRef.current;
        const last = list[list.length - 1];
        const prev = list[list.length - 2];
        const xLast = chart.timeScale().timeToCoordinate(last.time as UTCTimestamp);
        const xPrev = chart.timeScale().timeToCoordinate(prev.time as UTCTimestamp);
        if (xLast !== null && xPrev !== null && last.time !== prev.time) {
          const pxPerSec = (xLast - xPrev) / (last.time - prev.time);
          x = (xLast + (pt.time - last.time) * pxPerSec) as typeof xLast;
        }
      }

      const y = main.priceToCoordinate(pt.price);
      if (x === null || y === null) return null;
      return { x, y };
    }, []);

    const handleDrawClick = (e: React.MouseEvent) => {
      const pt = clientToChartPoint(e);
      if (!pt) return;

      if (activeTool === 'hline') {
        onAddDrawing({
          id: `hl_${Date.now()}`,
          type: 'hline',
          price: pt.price,
          color: '#2962ff',
        });
        onToolComplete();
        return;
      }

      if (activeTool === 'trendline' || activeTool === 'measure') {
        if (!draftStart) {
          setDraftStart(pt);
          setDraftHover(pt);
        } else {
          if (activeTool === 'trendline') {
            onAddDrawing({
              id: `tl_${Date.now()}`,
              type: 'trendline',
              p1: draftStart,
              p2: pt,
              color: '#2962ff',
            });
          } else {
            onAddDrawing({
              id: `ms_${Date.now()}`,
              type: 'measure',
              p1: draftStart,
              p2: pt,
            });
          }
          setDraftStart(null);
          setDraftHover(null);
          onToolComplete();
        }
      }
    };

    const handleDrawMove = (e: React.MouseEvent) => {
      if (!draftStart) return;
      const pt = clientToChartPoint(e);
      if (pt) setDraftHover(pt);
    };

    const handleContextMenu = (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (draftStart) {
        setDraftStart(null);
        setDraftHover(null);
      }

      const chart = chartRef.current;
      const main = mainSeriesRef.current;
      const el = containerRef.current;
      let price: number | null = null;
      let time: number | null = null;

      if (chart && main && el) {
        const rect = el.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const rawPrice = main.coordinateToPrice(y);
        if (rawPrice !== null && Number.isFinite(Number(rawPrice))) {
          price = Number(rawPrice);
        }
        const rawTime = chart.timeScale().coordinateToTime(x);
        if (typeof rawTime === 'number') {
          time = rawTime;
        }
      }

      onChartContextMenu({
        clientX: e.clientX,
        clientY: e.clientY,
        price,
        time,
      });
    };

    // Build SVG elements for trendlines and measure boxes (recomputed on overlayTick)
    const svgElements = useMemo(() => {
      void overlayTick;
      const items: DrawingItem[] = [...drawings];
      if (draftStart && draftHover && (activeTool === 'trendline' || activeTool === 'measure')) {
        if (activeTool === 'trendline') {
          items.push({
            id: '__draft__',
            type: 'trendline',
            p1: draftStart,
            p2: draftHover,
            color: '#2962ff',
          });
        } else {
          items.push({
            id: '__draft__',
            type: 'measure',
            p1: draftStart,
            p2: draftHover,
          });
        }
      }

      const intervalSec = getTimeframeSeconds(timeframe);

      return items.map((item) => {
        if (item.type === 'trendline') {
          const a = pointToPixel(item.p1);
          const b = pointToPixel(item.p2);
          if (!a || !b) return null;
          const isDraft = item.id === '__draft__';
          return (
            <g key={item.id}>
              <line
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={item.color}
                strokeWidth={2}
                strokeDasharray={isDraft ? '5 4' : undefined}
              />
              <circle cx={a.x} cy={a.y} r={4} fill="#ffffff" stroke={item.color} strokeWidth={2} />
              <circle cx={b.x} cy={b.y} r={4} fill="#ffffff" stroke={item.color} strokeWidth={2} />
            </g>
          );
        }

        if (item.type === 'measure') {
          const a = pointToPixel(item.p1);
          const b = pointToPixel(item.p2);
          if (!a || !b) return null;
          const x = Math.min(a.x, b.x);
          const y = Math.min(a.y, b.y);
          const w = Math.max(1, Math.abs(b.x - a.x));
          const h = Math.max(1, Math.abs(b.y - a.y));
          const diff = item.p2.price - item.p1.price;
          const pct = item.p1.price > 0 ? (diff / item.p1.price) * 100 : 0;
          const bars = Math.round(Math.abs(item.p2.time - item.p1.time) / intervalSec);
          const isUp = diff >= 0;
          const stroke = isUp ? colors.up : colors.down;
          const fill = isUp ? colors.upVol : colors.downVol;
          const label = `${isUp ? '+' : ''}${formatPrice(diff, info.pricePrecision)} (${
            isUp ? '+' : ''
          }${pct.toFixed(2)}%) · ${bars} 根`;
          const labelX = x + w / 2;
          const labelY = isUp ? Math.max(26, y - 10) : y + h + 22;

          return (
            <g key={item.id}>
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                fill={fill}
                stroke={stroke}
                strokeWidth={1.2}
                strokeDasharray="4 3"
              />
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={stroke} strokeWidth={1.2} />
              <g transform={`translate(${labelX}, ${labelY})`}>
                <rect
                  x={-105}
                  y={-13}
                  width={210}
                  height={22}
                  rx={4}
                  fill={stroke}
                />
                <text
                  x={0}
                  y={2}
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize="11"
                  fontWeight="600"
                >
                  {label}
                </text>
              </g>
            </g>
          );
        }
        return null;
      });
    }, [overlayTick, drawings, draftStart, draftHover, activeTool, timeframe, pointToPixel, info.pricePrecision]);

    const c = legend.candle;
    const candleUp = c ? c.close >= c.open : true;
    const candleChange = c ? c.close - c.open : 0;
    const candlePct = c && c.open > 0 ? (candleChange / c.open) * 100 : 0;

    return (
      <div className="tv-chart-stage" onContextMenu={handleContextMenu}>
        <div ref={containerRef} className="tv-chart-container" />

        {/* Floating TradingView-style OHLCV + Indicator Legend */}
        <div className="tv-legend tabular-nums">
          <div className="tv-legend-row">
            <span className="tv-legend-title">
              <span
                className={`tv-dot ${
                  connectionStatus === 'live'
                    ? 'live'
                    : connectionStatus === 'error'
                    ? 'error'
                    : 'connecting'
                }`}
              />
              {info.displayCode}
              <span className="tv-legend-tf">{timeframe.toUpperCase()}</span>
              <span className="tv-legend-tf">{info.exchange}</span>
            </span>

            {c && (
              <div className="tv-ohlc-group">
                <span>
                  <span className="tv-ohlc-label">开</span>
                  <span className={candleUp ? 'text-up' : 'text-down'}>
                    {formatPrice(c.open, info.pricePrecision)}
                  </span>
                </span>
                <span>
                  <span className="tv-ohlc-label">高</span>
                  <span className={candleUp ? 'text-up' : 'text-down'}>
                    {formatPrice(c.high, info.pricePrecision)}
                  </span>
                </span>
                <span>
                  <span className="tv-ohlc-label">低</span>
                  <span className={candleUp ? 'text-up' : 'text-down'}>
                    {formatPrice(c.low, info.pricePrecision)}
                  </span>
                </span>
                <span>
                  <span className="tv-ohlc-label">收</span>
                  <span className={candleUp ? 'text-up' : 'text-down'}>
                    {formatPrice(c.close, info.pricePrecision)}
                  </span>
                </span>
                <span className={candleUp ? 'text-up' : 'text-down'} style={{ fontWeight: 600 }}>
                  {candleUp ? '+' : ''}
                  {formatPrice(candleChange, info.pricePrecision)} ({candleUp ? '+' : ''}
                  {candlePct.toFixed(2)}%)
                </span>
                {indicators.volume && (
                  <span>
                    <span className="tv-ohlc-label">量</span>
                    <span style={{ color: 'var(--text-primary)' }}>{formatVolume(c.volume)}</span>
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Indicator values row */}
          <div className="tv-legend-indicators">
            {indicators.ma7 && legend.ma7 !== undefined && (
              <span style={{ color: '#f59e0b' }}>
                MA7: {formatPrice(legend.ma7, info.pricePrecision)}
              </span>
            )}
            {indicators.ma25 && legend.ma25 !== undefined && (
              <span style={{ color: '#ec4899' }}>
                MA25: {formatPrice(legend.ma25, info.pricePrecision)}
              </span>
            )}
            {indicators.ma99 && legend.ma99 !== undefined && (
              <span style={{ color: '#8b5cf6' }}>
                MA99: {formatPrice(legend.ma99, info.pricePrecision)}
              </span>
            )}
            {indicators.ema20 && legend.ema20 !== undefined && (
              <span style={{ color: '#06b6d4' }}>
                EMA20: {formatPrice(legend.ema20, info.pricePrecision)}
              </span>
            )}
            {indicators.boll && legend.bollMid !== undefined && (
              <span style={{ color: '#60a5fa' }}>
                BOLL(20,2): 上 {formatPrice(legend.bollUpper ?? 0, info.pricePrecision)} · 中{' '}
                {formatPrice(legend.bollMid, info.pricePrecision)} · 下{' '}
                {formatPrice(legend.bollLower ?? 0, info.pricePrecision)}
              </span>
            )}
          </div>
        </div>

        {/* SVG Drawing Layer */}
        <svg className="tv-draw-overlay" width="100%" height="100%">
          {svgElements}
        </svg>

        {/* Drawing click-capture layer (only active when a drawing tool is selected) */}
        {activeTool !== 'crosshair' && (
          <>
            <div
              className="tv-draw-capture"
              onClick={handleDrawClick}
              onMouseMove={handleDrawMove}
            />
            <div className="tv-draw-hint">
              {activeTool === 'hline' && '点击图表任意价格位置放置水平支撑/阻力线（按 Esc 退出）'}
              {activeTool === 'trendline' &&
                (draftStart
                  ? '点击第二个点完成趋势线绘制（按 Esc 取消）'
                  : '点击图表确定趋势线起点（按 Esc 退出）')}
              {activeTool === 'measure' &&
                (draftStart
                  ? '点击第二个点锁定涨跌幅测量（按 Esc 取消）'
                  : '点击图表确定测距起点（按 Esc 退出）')}
            </div>
          </>
        )}

        {loading && (
          <div className="tv-loading-badge">
            <span className="tv-spinner" />
            <span>正在获取 {info.displayCode} 实时行情...</span>
          </div>
        )}

        {!loading && errorMessage && candles.length === 0 && (
          <div className="tv-error-card">
            <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-bright)' }}>
              行情数据加载失败
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              {errorMessage}
            </div>
            <button className="tv-btn active" onClick={onRetry} style={{ marginTop: 4 }}>
              重新加载
            </button>
          </div>
        )}
      </div>
    );
  }
);

ChartCanvas.displayName = 'ChartCanvas';
