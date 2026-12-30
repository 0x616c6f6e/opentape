import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  ExternalLink,
  Flame,
  Link2,
  Maximize2,
  Minimize2,
  Play,
  Radar,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  ShieldAlert,
  Sliders,
  Sparkles,
  Trash2,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import {
  Candle,
  formatPrice,
  getSymbolInfo,
  MarketType,
  TickerData,
  Timeframe,
} from '../types/market';
import {
  AppSettings,
  DEFAULT_PORTFOLIO_RISK,
  ExchangeId,
} from '../types/settings';
import { SecretFieldName, UserVaultSecretStatus } from '../services/authService';
import {
  BacktestResult,
  optimizeStrategyParameters,
  PaperAccountState,
  PaperPosition,
  STRATEGY_LIST,
  StrategyConfig,
  StrategyId,
  StrategyOptimizationCandidate,
} from '../services/quantEngine';
import {
  closeExchangePositionOrder,
  CryptoAlphaTag,
  CryptoMacroOverview,
  CryptoScannerItem,
  DaemonRuntimeStats,
  ExchangeAccountSnapshot,
  fetchCryptoAlphaScanner,
  fetchCryptoMacroOverview,
  fetchExchangeAccount,
  fetchMemeRadar,
  inspectMemeToken,
  MemeInspectResponse,
  MemeTokenItem,
  placeExchangeOrder,
  QuantReviewResponse,
  requestAITradeReview,
  requestMemeAIAudit,
  ServerSignalEvent,
  ServerStrategyTask,
} from '../services/quantDaemonService';

export type QuantDrawerTab = 'backtest' | 'paper' | 'daemon' | 'scanner' | 'meme' | 'exchange';

interface QuantLabDrawerProps {
  open: boolean;
  activeTab: QuantDrawerTab;
  symbol: string;
  market: MarketType;
  timeframe: Timeframe;
  candles: Candle[];
  currentPrice: number;
  tickers: Record<string, TickerData>;
  settings: AppSettings;
  secretStatus: UserVaultSecretStatus;
  strategyConfig: StrategyConfig;
  backtestResult: BacktestResult;
  showMarkersOnChart: boolean;
  paperAccount: PaperAccountState;
  autoPaperEnabled: boolean;
  daemonStats: DaemonRuntimeStats | null;
  serverTasks: ServerStrategyTask[];
  serverEvents: ServerSignalEvent[];
  daemonBusy: boolean;
  webhookConfigured: boolean;
  onChangeTab: (tab: QuantDrawerTab) => void;
  onClose: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onSaveSecret: (field: SecretFieldName, value: string) => Promise<void>;
  onDeleteSecret: (field: SecretFieldName) => Promise<void>;
  onUpdateStrategy: (patch: Partial<StrategyConfig>) => void;
  onToggleMarkersOnChart: () => void;
  onToggleAutoPaper: () => void;
  onPaperOrder: (params: {
    side: 'long' | 'short';
    notionalUsd: number;
    stopLossPct: number;
    takeProfitPct: number;
    leverage?: number;
  }) => void;
  onClosePaperPosition: (posId: string, reason?: string) => void;
  onResetPaperAccount: () => void;
  onDeployServerTask: (opts: {
    intervalSeconds: number;
    pushWebhook: boolean;
    autoPaper: boolean;
    autoExchange?: boolean;
    exchangeNotionalUsd?: number;
    exchangeLeverage?: number;
    exchangeMarginMode?: 'isolated' | 'cross';
    requireAiConfirm: boolean;
  }) => void;
  onToggleServerTask: (taskId: string) => void;
  onDeleteServerTask: (taskId: string) => void;
  onRunServerTasksNow: (taskId?: string) => void;
  onClearServerEvents: () => void;
  onOpenWebhookSettings: () => void;
  onSelectSymbol: (symbol: string, market: MarketType) => void;
}

function fmtTime(tsSec: number): string {
  const d = new Date(tsSec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fmtUsd(val: number): string {
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  return `${sign}$${Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export const QuantLabDrawer: React.FC<QuantLabDrawerProps> = ({
  open,
  activeTab,
  symbol,
  market,
  timeframe,
  candles,
  currentPrice,
  tickers,
  settings,
  secretStatus,
  strategyConfig,
  backtestResult,
  showMarkersOnChart,
  paperAccount,
  autoPaperEnabled,
  daemonStats,
  serverTasks,
  serverEvents,
  daemonBusy,
  webhookConfigured,
  onChangeTab,
  onClose,
  onUpdateSettings,
  onSaveSecret,
  onDeleteSecret,
  onUpdateStrategy,
  onToggleMarkersOnChart,
  onToggleAutoPaper,
  onPaperOrder,
  onClosePaperPosition,
  onResetPaperAccount,
  onDeployServerTask,
  onToggleServerTask,
  onDeleteServerTask,
  onRunServerTasksNow,
  onClearServerEvents,
  onOpenWebhookSettings,
  onSelectSymbol,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [drawerHeight, setDrawerHeight] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('opentape_quant_drawer_height_v1'));
      if (Number.isFinite(saved) && saved >= 220 && saved <= 900) return saved;
    } catch {
      // ignore
    }
    return 320;
  });
  const [resizing, setResizing] = useState(false);
  const [btView, setBtView] = useState<'equity' | 'trades'>('equity');
  const [paperView, setPaperView] = useState<'positions' | 'history'>('positions');
  const [daemonView, setDaemonView] = useState<'tasks' | 'events'>('tasks');
  const [deployInterval, setDeployInterval] = useState<number>(60);
  const [deployWebhook, setDeployWebhook] = useState<boolean>(true);
  const [deployPaper, setDeployPaper] = useState<boolean>(true);
  const [deployExchange, setDeployExchange] = useState<boolean>(false);
  const [deployExUsd, setDeployExUsd] = useState<string>('50');
  const [deployExLev, setDeployExLev] = useState<number>(3);
  const [deployExMargin, setDeployExMargin] = useState<'isolated' | 'cross'>('isolated');
  const [deployAiConfirm, setDeployAiConfirm] = useState<boolean>(false);
  const [orderSide, setOrderSide] = useState<'long' | 'short'>('long');
  const [orderUsd, setOrderUsd] = useState<string>('10000');
  const [orderLeverage, setOrderLeverage] = useState<number>(1);
  const [orderSlPct, setOrderSlPct] = useState<string>('3');
  const [orderTpPct, setOrderTpPct] = useState<string>('6');

  // Crypto Derivatives Alpha Scanner + Macro Sentiment state
  const [scannerItems, setScannerItems] = useState<CryptoScannerItem[]>([]);
  const [scannerProvider, setScannerProvider] = useState<string>('');
  const [scannerTotal, setScannerTotal] = useState<number>(0);
  const [scannerLoading, setScannerLoading] = useState<boolean>(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const [scannerFilter, setScannerFilter] = useState<'all' | CryptoAlphaTag>('all');
  const [macroOverview, setMacroOverview] = useState<CryptoMacroOverview | null>(null);

  // Walk-Forward Parameter Optimizer state
  const [optResults, setOptResults] = useState<StrategyOptimizationCandidate[] | null>(null);

  // Encrypted Exchange Live/Testnet Bridge state
  const [exKeyDraft, setExKeyDraft] = useState('');
  const [exSecretDraft, setExSecretDraft] = useState('');
  const [exPassDraft, setExPassDraft] = useState('');
  const [exSaving, setExSaving] = useState(false);
  const [exSyncing, setExSyncing] = useState(false);
  const [exError, setExError] = useState<string | null>(null);
  const [exNotice, setExNotice] = useState<string | null>(null);
  const [exSnapshot, setExSnapshot] = useState<ExchangeAccountSnapshot | null>(null);
  const [exOrderSide, setExOrderSide] = useState<'long' | 'short'>('long');
  const [exOrderType, setExOrderType] = useState<'market' | 'limit'>('market');
  const [exLimitPrice, setExLimitPrice] = useState('');
  const [exLeverage, setExLeverage] = useState<number>(5);
  const [exMarginMode, setExMarginMode] = useState<'isolated' | 'cross'>('isolated');
  const [exOrderUsd, setExOrderUsd] = useState('50');
  const [exOrderSlPct, setExOrderSlPct] = useState('2.5');
  const [exOrderTpPct, setExOrderTpPct] = useState('5');
  const [exOrderConfirm, setExOrderConfirm] = useState(false);
  const [exOrdering, setExOrdering] = useState(false);
  const [exClosingSym, setExClosingSym] = useState<string | null>(null);

  // AI Trade Post-Mortem Review state
  const [reviewLoading, setReviewLoading] = useState<boolean>(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewResult, setReviewResult] = useState<QuantReviewResponse | null>(null);

  // Golden Dog (On-Chain Meme Coin) Radar & Security Audit state
  const [memeChain, setMemeChain] = useState<'all' | 'solana' | 'bsc' | 'base' | 'ethereum'>('all');
  const [memeItems, setMemeItems] = useState<MemeTokenItem[]>([]);
  const [memeLoading, setMemeLoading] = useState(false);
  const [memeError, setMemeError] = useState<string | null>(null);
  const [memeSearchQuery, setMemeSearchQuery] = useState('');
  const [memeInspecting, setMemeInspecting] = useState(false);
  const [memeInspectRes, setMemeInspectRes] = useState<MemeInspectResponse | null>(null);
  const [memeAiLoading, setMemeAiLoading] = useState(false);
  const [memeAiReport, setMemeAiReport] = useState<{
    report: string;
    model: string;
    provider: string;
  } | null>(null);
  const [memeCopiedCa, setMemeCopiedCa] = useState(false);

  const loadMemeRadar = async (chain = memeChain, refresh = false) => {
    setMemeLoading(true);
    setMemeError(null);
    try {
      const res = await fetchMemeRadar(chain, refresh);
      setMemeItems(res.items || []);
    } catch (err) {
      setMemeError(err instanceof Error ? err.message : '金狗雷达拉取失败');
    } finally {
      setMemeLoading(false);
    }
  };

  const handleInspectMeme = async (query: string) => {
    const q = query.trim();
    if (!q) return;
    setMemeInspecting(true);
    setMemeError(null);
    setMemeAiReport(null);
    try {
      const res = await inspectMemeToken(q);
      setMemeInspectRes(res);
    } catch (err) {
      setMemeError(err instanceof Error ? err.message : '合约查盘失败');
    } finally {
      setMemeInspecting(false);
    }
  };

  const handleRunMemeAiAudit = async () => {
    if (!memeInspectRes) return;
    setMemeAiLoading(true);
    setMemeError(null);
    try {
      const res = await requestMemeAIAudit(memeInspectRes.token, memeInspectRes.security);
      setMemeAiReport(res);
    } catch (err) {
      setMemeError(err instanceof Error ? err.message : 'AI 金狗研判失败');
    } finally {
      setMemeAiLoading(false);
    }
  };

  useEffect(() => {
    if (open && activeTab === 'meme' && memeItems.length === 0 && !memeLoading) {
      void loadMemeRadar(memeChain, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeTab]);

  const portfolioRisk = settings.portfolioRisk ?? DEFAULT_PORTFOLIO_RISK;

  const loadCryptoScanner = async (refresh = false) => {
    setScannerLoading(true);
    setScannerError(null);
    try {
      const [scanRes, macroRes] = await Promise.allSettled([
        fetchCryptoAlphaScanner(refresh),
        fetchCryptoMacroOverview(),
      ]);
      if (scanRes.status === 'fulfilled') {
        setScannerItems(scanRes.value.items || []);
        setScannerProvider(scanRes.value.provider || '');
        setScannerTotal(scanRes.value.totalTracked || scanRes.value.items?.length || 0);
      } else {
        throw scanRes.reason;
      }
      if (macroRes.status === 'fulfilled') {
        setMacroOverview(macroRes.value);
      }
    } catch (err) {
      setScannerError(err instanceof Error ? err.message : '加密衍生品扫描失败');
    } finally {
      setScannerLoading(false);
    }
  };

  useEffect(() => {
    if (open && activeTab === 'scanner' && scannerItems.length === 0 && !scannerLoading) {
      void loadCryptoScanner(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeTab]);

  const handleRunOptimizer = () => {
    const top = optimizeStrategyParameters(candles, strategyConfig, timeframe, market);
    setOptResults(top);
  };

  const handleSaveExchangeSecrets = async () => {
    setExSaving(true);
    setExError(null);
    setExNotice(null);
    try {
      if (exKeyDraft.trim()) await onSaveSecret('exchangeApiKey', exKeyDraft.trim());
      if (exSecretDraft.trim()) await onSaveSecret('exchangeApiSecret', exSecretDraft.trim());
      if (exPassDraft.trim()) await onSaveSecret('exchangePassphrase', exPassDraft.trim());
      setExKeyDraft('');
      setExSecretDraft('');
      setExPassDraft('');
      setExNotice('交易所密钥已通过 AES-256-GCM 加密保存至当前账号');
    } catch (err) {
      setExError(err instanceof Error ? err.message : '保存密钥失败');
    } finally {
      setExSaving(false);
    }
  };

  const handleSyncExchange = async () => {
    setExSyncing(true);
    setExError(null);
    setExNotice(null);
    try {
      const snap = await fetchExchangeAccount();
      setExSnapshot(snap);
      setExNotice(
        `同步成功 (${snap.exchangeId.toUpperCase()} ${snap.testnet ? '测试网' : '实盘'})`
      );
    } catch (err) {
      setExError(err instanceof Error ? err.message : '同步交易所账户失败');
    } finally {
      setExSyncing(false);
    }
  };

  const handlePlaceExchangeOrder = async () => {
    const usd = parseFloat(exOrderUsd);
    if (!exOrderConfirm || !Number.isFinite(usd) || usd <= 0 || currentPrice <= 0) return;
    setExOrdering(true);
    setExError(null);
    setExNotice(null);
    try {
      const slPct = Math.max(0, parseFloat(exOrderSlPct) || 0);
      const tpPct = Math.max(0, parseFloat(exOrderTpPct) || 0);
      const stopLoss =
        slPct > 0
          ? exOrderSide === 'long'
            ? currentPrice * (1 - slPct / 100)
            : currentPrice * (1 + slPct / 100)
          : 0;
      const takeProfit =
        tpPct > 0
          ? exOrderSide === 'long'
            ? currentPrice * (1 + tpPct / 100)
            : currentPrice * (1 - tpPct / 100)
          : 0;
      const res = await placeExchangeOrder({
        symbol,
        side: exOrderSide,
        notionalUsd: usd,
        referencePrice: currentPrice,
        orderType: exOrderType,
        limitPrice: exOrderType === 'limit' ? parseFloat(exLimitPrice) || 0 : 0,
        leverage: exLeverage,
        marginMode: exMarginMode,
        stopLoss,
        takeProfit,
        confirmed: true,
      });
      setExOrderConfirm(false);
      setExNotice(
        `✓ 已下单 ${res.symbol} ${res.side.toUpperCase()} ${res.leverage ?? exLeverage}x (${
          res.orderType === 'limit' ? '限价' : '市价'
        }) qty=${res.qty} ($${res.notionalUsd}) · 单号 ${res.orderId}${
          res.warning ? ` · ${res.warning}` : ''
        }`
      );
      void handleSyncExchange();
    } catch (err) {
      setExError(err instanceof Error ? err.message : '下单失败');
    } finally {
      setExOrdering(false);
    }
  };

  const handleCloseExchangePos = async (sym: string, side: 'long' | 'short', qty: number) => {
    setExClosingSym(sym);
    setExError(null);
    setExNotice(null);
    try {
      const res = await closeExchangePositionOrder({ symbol: sym, side, qty });
      setExNotice(`✓ 已市价平仓 ${res.symbol} (单号 ${res.orderId})`);
      void handleSyncExchange();
    } catch (err) {
      setExError(err instanceof Error ? err.message : '平仓失败');
    } finally {
      setExClosingSym(null);
    }
  };

  const handleRunAIReview = async (source: 'paper' | 'backtest' | 'exchange') => {
    setReviewLoading(true);
    setReviewError(null);
    try {
      const res = await requestAITradeReview({
        source,
        symbol,
        timeframe,
        trades:
          source === 'backtest'
            ? backtestResult.trades.map((t) => ({
                side: t.side,
                entryPrice: t.entryPrice,
                exitPrice: t.exitPrice,
                pnl: t.pnl,
                pnlPct: t.pnlPct,
                exitReason: t.exitReason,
              }))
            : source === 'exchange'
            ? (exSnapshot?.recentFills || []).map((f) => ({
                symbol: f.symbol,
                side: f.side,
                entryPrice: f.entryPrice,
                exitPrice: f.exitPrice,
                pnl: f.pnl,
                pnlPct: f.pnlPct,
                reason: f.reason,
              }))
            : undefined,
      });
      setReviewResult(res);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'AI 复盘失败');
    } finally {
      setReviewLoading(false);
    }
  };

  const info = useMemo(() => getSymbolInfo(symbol, market), [symbol, market]);

  // Compute live Paper Account valuation across all open positions
  const paperStats = useMemo(() => {
    let marginAndValue = 0;
    let unrealizedPnl = 0;
    const enrichedPositions = paperAccount.positions.map((pos) => {
      const livePx =
        tickers[pos.symbol]?.price ??
        (pos.symbol === symbol && currentPrice > 0 ? currentPrice : pos.entryPrice);
      const pnl =
        pos.side === 'long'
          ? (livePx - pos.entryPrice) * pos.qty
          : (pos.entryPrice - livePx) * pos.qty;
      const costBasis = pos.entryPrice * pos.qty;
      const marginBase = pos.marginUsed && pos.marginUsed > 0 ? pos.marginUsed : costBasis;
      const pnlPct = marginBase > 0 ? (pnl / marginBase) * 100 : 0;
      marginAndValue += Math.max(0, marginBase + pnl);
      unrealizedPnl += pnl;
      return { pos, livePx, pnl, pnlPct };
    });
    const totalEquity = paperAccount.cash + marginAndValue;
    const totalReturnPct =
      paperAccount.initialCapital > 0
        ? ((totalEquity - paperAccount.initialCapital) / paperAccount.initialCapital) * 100
        : 0;
    return { totalEquity, unrealizedPnl, totalReturnPct, enrichedPositions };
  }, [paperAccount, tickers, symbol, currentPrice]);

  // Build crisp SVG Equity Curve path
  const equitySvg = useMemo(() => {
    const pts = backtestResult.equityCurve;
    if (pts.length < 2) return null;
    const w = 680;
    const h = 112;
    const padX = 6;
    const padY = 10;

    let minEq = backtestResult.metrics.initialCapital;
    let maxEq = backtestResult.metrics.initialCapital;
    for (const p of pts) {
      if (p.equity < minEq) minEq = p.equity;
      if (p.equity > maxEq) maxEq = p.equity;
    }
    const span = Math.max(maxEq - minEq, backtestResult.metrics.initialCapital * 0.01);
    const toX = (i: number) => padX + (i / (pts.length - 1)) * (w - padX * 2);
    const toY = (eq: number) => h - padY - ((eq - minEq) / span) * (h - padY * 2);

    const linePath = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(p.equity).toFixed(1)}`)
      .join(' ');
    const baseY = toY(backtestResult.metrics.initialCapital);
    const areaPath = `${linePath} L${toX(pts.length - 1).toFixed(1)},${(h - padY).toFixed(
      1
    )} L${toX(0).toFixed(1)},${(h - padY).toFixed(1)} Z`;

    return { w, h, linePath, areaPath, baseY, minEq, maxEq };
  }, [backtestResult]);

  const handleStartResize = (e: React.MouseEvent) => {
    e.preventDefault();
    if (maximized) setMaximized(false);
    const startY = e.clientY;
    const startH = expanded ? Math.max(drawerHeight, 440) : drawerHeight;
    setResizing(true);

    const onMove = (ev: MouseEvent) => {
      const maxH = Math.max(360, Math.floor(window.innerHeight * 0.85));
      const nextH = Math.max(220, Math.min(maxH, Math.round(startH + (startY - ev.clientY))));
      setDrawerHeight(nextH);
      setExpanded(nextH >= 420);
    };

    const onUp = () => {
      setResizing(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      try {
        window.localStorage.setItem('opentape_quant_drawer_height_v1', String(drawerHeight));
      } catch {
        // ignore
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  useEffect(() => {
    if (!resizing) {
      try {
        window.localStorage.setItem('opentape_quant_drawer_height_v1', String(drawerHeight));
      } catch {
        // ignore
      }
    }
  }, [drawerHeight, resizing]);

  if (!open) return null;

  const m = backtestResult.metrics;
  const activeStrategyMeta =
    STRATEGY_LIST.find((s) => s.id === strategyConfig.strategyId) ?? STRATEGY_LIST[0];

  const handleSubmitOrder = () => {
    const usd = parseFloat(orderUsd);
    if (!Number.isFinite(usd) || usd <= 0 || currentPrice <= 0) return;
    onPaperOrder({
      side: orderSide,
      notionalUsd: usd,
      leverage: orderLeverage,
      stopLossPct: Math.max(0, parseFloat(orderSlPct) || 0),
      takeProfitPct: Math.max(0, parseFloat(orderTpPct) || 0),
    });
  };

  return (
    <section
      className={`tv-quant-drawer ${expanded ? 'expanded' : ''} ${maximized ? 'maximized' : ''} ${
        resizing ? 'resizing' : ''
      }`}
      style={maximized ? undefined : { height: `${drawerHeight}px` }}
      aria-label="量化实验室"
    >
      {/* Top Drag-to-Resize Handle */}
      <div
        className="tv-quant-resizer"
        onMouseDown={handleStartResize}
        onDoubleClick={() => {
          setMaximized(false);
          setDrawerHeight((h) => {
            const next = h >= 440 ? 300 : Math.min(540, Math.floor(window.innerHeight * 0.58));
            setExpanded(next >= 420);
            return next;
          });
        }}
        title="按住上下拖动自由调整高度（双击快速切换高/中高度）"
      >
        <span className="tv-quant-resizer-pill" />
      </div>

      {/* Drawer Header Bar */}
      <div className="tv-quant-header">
        <div className="tv-quant-tabs">
          <button
            className={`tv-quant-tab ${activeTab === 'backtest' ? 'active' : ''}`}
            onClick={() => onChangeTab('backtest')}
          >
            <Activity size={13} />
            <span>策略回测</span>
            <span className="tv-quant-tab-meta">
              {info.displayCode} · {timeframe.toUpperCase()} · {activeStrategyMeta.shortName}
            </span>
          </button>

          <button
            className={`tv-quant-tab ${activeTab === 'paper' ? 'active' : ''}`}
            onClick={() => onChangeTab('paper')}
          >
            <Wallet size={13} />
            <span>模拟盘 (Paper)</span>
            <span
              className={`tv-quant-tab-pill tabular-nums ${
                paperStats.totalReturnPct >= 0 ? 'up' : 'down'
              }`}
            >
              ${paperStats.totalEquity.toLocaleString('en-US', { maximumFractionDigits: 0 })} (
              {paperStats.totalReturnPct >= 0 ? '+' : ''}
              {paperStats.totalReturnPct.toFixed(2)}%)
            </span>
            {autoPaperEnabled && <span className="tv-quant-bot-pill">🤖 跟单中</span>}
          </button>

          <button
            className={`tv-quant-tab ${activeTab === 'daemon' ? 'active' : ''}`}
            onClick={() => onChangeTab('daemon')}
          >
            <Server size={13} />
            <span>7×24 后台引擎</span>
            <span className="tv-quant-tab-meta">
              {serverTasks.filter((t) => t.enabled).length}/{serverTasks.length} 运行
            </span>
          </button>

          <button
            className={`tv-quant-tab ${activeTab === 'scanner' ? 'active' : ''}`}
            onClick={() => onChangeTab('scanner')}
          >
            <Radar size={13} />
            <span>加密衍生品雷达</span>
            <span className="tv-quant-tab-meta">
              {scannerItems.filter((i) => i.tag !== 'neutral').length > 0
                ? `${scannerItems.filter((i) => i.tag !== 'neutral').length} 异动`
                : '费率·OI'}
            </span>
          </button>

          <button
            className={`tv-quant-tab ${activeTab === 'meme' ? 'active' : ''}`}
            onClick={() => onChangeTab('meme')}
          >
            <Flame size={13} style={{ color: '#f59e0b' }} />
            <span>打金狗</span>
            <span className="tv-quant-tab-meta">
              {memeItems.filter((i) => i.goldenScore >= 75).length > 0
                ? `${memeItems.filter((i) => i.goldenScore >= 75).length} 潜力`
                : 'SOL/BSC/Base'}
            </span>
          </button>

          <button
            className={`tv-quant-tab ${activeTab === 'exchange' ? 'active' : ''}`}
            onClick={() => onChangeTab('exchange')}
          >
            <Link2 size={13} />
            <span>实盘桥接</span>
            <span className="tv-quant-tab-meta">
              {secretStatus.exchangeApiKey?.configured
                ? `${(settings.exchangeId || 'bybit').toUpperCase()}·${
                    settings.exchangeTestnet !== false ? '测试网' : '实盘'
                  }`
                : 'Binance/Bybit/OKX/Gate'}
            </span>
          </button>
        </div>

        <div className="tv-quant-actions">
          {activeTab === 'backtest' && (
            <button
              className={`tv-btn ${showMarkersOnChart ? 'active' : ''}`}
              style={{ height: 24, fontSize: 11.5, padding: '0 8px' }}
              onClick={onToggleMarkersOnChart}
              title="在 K 线图上显示或隐藏回测买卖点箭头"
            >
              {showMarkersOnChart ? <Eye size={12} /> : <EyeOff size={12} />}
              <span>图上买卖点</span>
            </button>
          )}

          <button
            className="tv-btn tv-btn-icon"
            style={{ width: 24, height: 24 }}
            onClick={() => {
              setMaximized(false);
              if (expanded) {
                setExpanded(false);
                setDrawerHeight(300);
              } else {
                setExpanded(true);
                setDrawerHeight(Math.min(520, Math.floor(window.innerHeight * 0.55)));
              }
            }}
            title={expanded ? '恢复标准高度' : '展开更高视图'}
          >
            {expanded ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          </button>

          <button
            className={`tv-btn tv-btn-icon ${maximized ? 'active' : ''}`}
            style={{ width: 24, height: 24 }}
            onClick={() => setMaximized((v) => !v)}
            title={maximized ? '退出全屏视图' : '全屏展开量化实验室'}
          >
            {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>

          <button
            className="tv-btn tv-btn-icon"
            style={{ width: 24, height: 24 }}
            onClick={onClose}
            title="收起量化面板"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* TAB 1: STRATEGY BACKTESTER */}
      {activeTab === 'backtest' && (
        <div className="tv-quant-body">
          {/* Strategy Selector & Parameters Strip */}
          <div className="tv-quant-params">
            <select
              className="tv-slot-provider-select"
              style={{ height: 26 }}
              value={strategyConfig.strategyId}
              onChange={(e) => {
                const nextId = e.target.value as StrategyId;
                if (nextId === 'trend_pullback') {
                  onUpdateStrategy({
                    strategyId: nextId,
                    allowShort: true,
                    confirmClose: true,
                    useAtrStops: true,
                    atrSlMult: 1.8,
                    atrTpMult: 3.6,
                    trendFilterPeriod: 0,
                  });
                } else if (nextId === 'vol_squeeze') {
                  onUpdateStrategy({
                    strategyId: nextId,
                    allowShort: true,
                    confirmClose: true,
                    useAtrStops: true,
                    atrSlMult: 2,
                    atrTpMult: 4,
                  });
                } else {
                  onUpdateStrategy({ strategyId: nextId });
                }
              }}
            >
              {STRATEGY_LIST.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>

            {strategyConfig.strategyId === 'ma_cross' && (
              <>
                <label className="tv-qparam">
                  <span>快线</span>
                  <input
                    type="number"
                    min={2}
                    max={100}
                    value={strategyConfig.fastPeriod}
                    onChange={(e) => onUpdateStrategy({ fastPeriod: Number(e.target.value) || 7 })}
                  />
                </label>
                <label className="tv-qparam">
                  <span>慢线</span>
                  <input
                    type="number"
                    min={3}
                    max={250}
                    value={strategyConfig.slowPeriod}
                    onChange={(e) => onUpdateStrategy({ slowPeriod: Number(e.target.value) || 25 })}
                  />
                </label>
                <label className="tv-qparam-check">
                  <input
                    type="checkbox"
                    checked={strategyConfig.useEma}
                    onChange={(e) => onUpdateStrategy({ useEma: e.target.checked })}
                  />
                  <span>EMA</span>
                </label>
              </>
            )}

            {strategyConfig.strategyId === 'rsi_reversion' && (
              <>
                <label className="tv-qparam">
                  <span>周期</span>
                  <input
                    type="number"
                    min={2}
                    max={50}
                    value={strategyConfig.rsiPeriod}
                    onChange={(e) => onUpdateStrategy({ rsiPeriod: Number(e.target.value) || 14 })}
                  />
                </label>
                <label className="tv-qparam">
                  <span>超卖</span>
                  <input
                    type="number"
                    min={5}
                    max={49}
                    value={strategyConfig.rsiOversold}
                    onChange={(e) => onUpdateStrategy({ rsiOversold: Number(e.target.value) || 30 })}
                  />
                </label>
                <label className="tv-qparam">
                  <span>超买</span>
                  <input
                    type="number"
                    min={51}
                    max={95}
                    value={strategyConfig.rsiOverbought}
                    onChange={(e) =>
                      onUpdateStrategy({ rsiOverbought: Number(e.target.value) || 70 })
                    }
                  />
                </label>
              </>
            )}

            {strategyConfig.strategyId === 'boll_band' && (
              <>
                <label className="tv-qparam">
                  <span>周期</span>
                  <input
                    type="number"
                    min={5}
                    max={100}
                    value={strategyConfig.bollPeriod}
                    onChange={(e) => onUpdateStrategy({ bollPeriod: Number(e.target.value) || 20 })}
                  />
                </label>
                <label className="tv-qparam">
                  <span>标准差</span>
                  <input
                    type="number"
                    step={0.5}
                    min={1}
                    max={4}
                    value={strategyConfig.bollStd}
                    onChange={(e) => onUpdateStrategy({ bollStd: Number(e.target.value) || 2 })}
                  />
                </label>
                <select
                  className="tv-slot-provider-select"
                  style={{ height: 26 }}
                  value={strategyConfig.bollMode}
                  onChange={(e) =>
                    onUpdateStrategy({ bollMode: e.target.value as 'reversion' | 'breakout' })
                  }
                >
                  <option value="reversion">下轨反弹回归</option>
                  <option value="breakout">上轨动量突破</option>
                </select>
              </>
            )}

            {strategyConfig.strategyId === 'donchian' && (
              <>
                <label className="tv-qparam">
                  <span>入场周期</span>
                  <input
                    type="number"
                    min={5}
                    max={120}
                    value={strategyConfig.donchianEntry}
                    onChange={(e) =>
                      onUpdateStrategy({ donchianEntry: Number(e.target.value) || 20 })
                    }
                  />
                </label>
                <label className="tv-qparam">
                  <span>离场周期</span>
                  <input
                    type="number"
                    min={2}
                    max={80}
                    value={strategyConfig.donchianExit}
                    onChange={(e) =>
                      onUpdateStrategy({ donchianExit: Number(e.target.value) || 10 })
                    }
                  />
                </label>
              </>
            )}

            {strategyConfig.strategyId === 'trend_pullback' && (
              <>
                <label className="tv-qparam">
                  <span>回踩EMA</span>
                  <input
                    type="number"
                    min={5}
                    max={60}
                    value={strategyConfig.pullbackFast ?? 20}
                    onChange={(e) =>
                      onUpdateStrategy({ pullbackFast: Number(e.target.value) || 20 })
                    }
                  />
                </label>
                <label className="tv-qparam">
                  <span>大势EMA</span>
                  <input
                    type="number"
                    min={20}
                    max={200}
                    value={strategyConfig.pullbackSlow ?? 60}
                    onChange={(e) =>
                      onUpdateStrategy({ pullbackSlow: Number(e.target.value) || 60 })
                    }
                  />
                </label>
              </>
            )}

            {strategyConfig.strategyId === 'vol_squeeze' && (
              <>
                <label className="tv-qparam">
                  <span>周期</span>
                  <input
                    type="number"
                    min={10}
                    max={60}
                    value={strategyConfig.squeezePeriod ?? 20}
                    onChange={(e) =>
                      onUpdateStrategy({ squeezePeriod: Number(e.target.value) || 20 })
                    }
                  />
                </label>
                <label className="tv-qparam">
                  <span>KC倍</span>
                  <input
                    type="number"
                    step={0.1}
                    min={0.5}
                    max={3}
                    value={strategyConfig.squeezeKcMult ?? 1.5}
                    onChange={(e) =>
                      onUpdateStrategy({ squeezeKcMult: Number(e.target.value) || 1.5 })
                    }
                  />
                </label>
              </>
            )}

            <div className="tv-divider-v" style={{ height: 16 }} />

            <label className="tv-qparam">
              <span>止损%</span>
              <input
                type="number"
                step={0.5}
                min={0}
                max={50}
                value={strategyConfig.stopLossPct}
                onChange={(e) =>
                  onUpdateStrategy({ stopLossPct: Math.max(0, Number(e.target.value) || 0) })
                }
              />
            </label>
            <label className="tv-qparam">
              <span>止盈%</span>
              <input
                type="number"
                step={0.5}
                min={0}
                max={200}
                value={strategyConfig.takeProfitPct}
                onChange={(e) =>
                  onUpdateStrategy({ takeProfitPct: Math.max(0, Number(e.target.value) || 0) })
                }
              />
            </label>
            <label className="tv-qparam">
              <span>费率bps</span>
              <input
                type="number"
                min={0}
                max={100}
                value={strategyConfig.feeBps}
                onChange={(e) =>
                  onUpdateStrategy({ feeBps: Math.max(0, Number(e.target.value) || 0) })
                }
              />
            </label>
            <label className="tv-qparam-check">
              <input
                type="checkbox"
                checked={strategyConfig.allowShort}
                onChange={(e) => onUpdateStrategy({ allowShort: e.target.checked })}
              />
              <span>允许做空</span>
            </label>
          </div>

          {/* Pro Crypto Edge Filters & Dynamic Risk Strip */}
          <div
            className="tv-quant-params"
            style={{ paddingTop: 4, paddingBottom: 5, borderTop: '1px dashed var(--border)' }}
          >
            <label
              className="tv-qparam-check"
              title="7×24 后台仅使用已收盘 K 线触发信号，避免盘中插针假突破"
            >
              <input
                type="checkbox"
                checked={strategyConfig.confirmClose !== false}
                onChange={(e) => onUpdateStrategy({ confirmClose: e.target.checked })}
              />
              <span>收盘确认</span>
            </label>

            <label className="tv-qparam" title="仅顺大趋势方向开仓（收盘需站上/跌破该 EMA）">
              <span>趋势过滤</span>
              <select
                className="tv-slot-provider-select"
                style={{ height: 22, fontSize: 11 }}
                value={strategyConfig.trendFilterPeriod || 0}
                onChange={(e) => onUpdateStrategy({ trendFilterPeriod: Number(e.target.value) || 0 })}
              >
                <option value={0}>关闭</option>
                <option value={50}>EMA50</option>
                <option value={100}>EMA100</option>
                <option value={200}>EMA200</option>
              </select>
            </label>

            <label className="tv-qparam" title="开仓 K 线成交量必须大于 20 周期均量的指定倍数">
              <span>量比≥</span>
              <select
                className="tv-slot-provider-select"
                style={{ height: 22, fontSize: 11 }}
                value={strategyConfig.volumeFilterRatio || 0}
                onChange={(e) => onUpdateStrategy({ volumeFilterRatio: Number(e.target.value) || 0 })}
              >
                <option value={0}>关闭</option>
                <option value={1.2}>1.2x</option>
                <option value={1.5}>1.5x</option>
                <option value={2}>2.0x</option>
              </select>
            </label>

            <label className="tv-qparam-check" title="按 ATR(14) 波动率动态计算止损止盈距离">
              <input
                type="checkbox"
                checked={Boolean(strategyConfig.useAtrStops)}
                onChange={(e) => onUpdateStrategy({ useAtrStops: e.target.checked })}
              />
              <span>ATR止损</span>
            </label>

            {strategyConfig.useAtrStops && (
              <>
                <label className="tv-qparam">
                  <span>SL×ATR</span>
                  <input
                    type="number"
                    step={0.5}
                    min={0.5}
                    max={8}
                    value={strategyConfig.atrSlMult ?? 2}
                    onChange={(e) =>
                      onUpdateStrategy({ atrSlMult: Math.max(0.5, Number(e.target.value) || 2) })
                    }
                  />
                </label>
                <label className="tv-qparam">
                  <span>TP×ATR</span>
                  <input
                    type="number"
                    step={0.5}
                    min={0}
                    max={15}
                    value={strategyConfig.atrTpMult ?? 4}
                    onChange={(e) =>
                      onUpdateStrategy({ atrTpMult: Math.max(0, Number(e.target.value) || 0) })
                    }
                  />
                </label>
              </>
            )}

            <label className="tv-qparam-check" title="浮盈达到 1 倍止损风险(1R)时自动将止损移至开仓成本价">
              <input
                type="checkbox"
                checked={Boolean(strategyConfig.breakevenAt1R)}
                onChange={(e) => onUpdateStrategy({ breakevenAt1R: e.target.checked })}
              />
              <span>1R移保本</span>
            </label>

            <label className="tv-qparam" title="移动追踪止盈回撤百分比（0=关闭）">
              <span>移动止盈%</span>
              <input
                type="number"
                step={0.5}
                min={0}
                max={30}
                value={strategyConfig.trailingStopPct ?? 0}
                onChange={(e) =>
                  onUpdateStrategy({ trailingStopPct: Math.max(0, Number(e.target.value) || 0) })
                }
              />
            </label>

            <label className="tv-qparam" title="单笔最大风险占总资金百分比（按止损距离自动算仓位，0=固定比例）">
              <span>风险仓位%</span>
              <input
                type="number"
                step={0.5}
                min={0}
                max={10}
                value={strategyConfig.riskPerTradePct ?? 0}
                onChange={(e) =>
                  onUpdateStrategy({ riskPerTradePct: Math.max(0, Number(e.target.value) || 0) })
                }
              />
            </label>
          </div>

          {/* KPI Strip */}
          <div className="tv-quant-kpis tabular-nums">
            <div className="tv-qkpi">
              <span className="tv-qkpi-lbl">策略净收益</span>
              <span className={`tv-qkpi-val ${m.netProfit >= 0 ? 'text-up' : 'text-down'}`}>
                {fmtUsd(m.netProfit)} ({m.netProfitPct >= 0 ? '+' : ''}
                {m.netProfitPct.toFixed(2)}%)
              </span>
            </div>
            <div className="tv-qkpi">
              <span className="tv-qkpi-lbl">同期买入持有</span>
              <span className={`tv-qkpi-val ${m.buyHoldPct >= 0 ? 'text-up' : 'text-down'}`}>
                {m.buyHoldPct >= 0 ? '+' : ''}
                {m.buyHoldPct.toFixed(2)}%
              </span>
            </div>
            <div className="tv-qkpi">
              <span className="tv-qkpi-lbl">胜率</span>
              <span className="tv-qkpi-val">
                {m.winRate.toFixed(1)}% ({m.winningTrades}胜/{m.losingTrades}负)
              </span>
            </div>
            <div className="tv-qkpi">
              <span className="tv-qkpi-lbl">盈亏比 (PF)</span>
              <span className="tv-qkpi-val">{m.profitFactor.toFixed(2)}</span>
            </div>
            <div className="tv-qkpi">
              <span className="tv-qkpi-lbl">最大回撤</span>
              <span className="tv-qkpi-val text-down">-{m.maxDrawdownPct.toFixed(2)}%</span>
            </div>
            <div className="tv-qkpi">
              <span className="tv-qkpi-lbl">年化夏普 / 手续费</span>
              <span className="tv-qkpi-val">
                {m.sharpeRatio.toFixed(2)} · ${m.totalFees.toFixed(1)}
              </span>
            </div>
            {backtestResult.walkForward && (
              <div
                className="tv-qkpi"
                title={`前70%样本内: ${backtestResult.walkForward.inSamplePnlPct.toFixed(
                  1
                )}% (${backtestResult.walkForward.inSampleTrades}笔) | 后30%样本外: ${backtestResult.walkForward.outOfSamplePnlPct.toFixed(
                  1
                )}% (${backtestResult.walkForward.outOfSampleTrades}笔)`}
              >
                <span className="tv-qkpi-lbl">样本外验证 (70/30)</span>
                <span
                  className={`tv-qkpi-val ${
                    backtestResult.walkForward.verdict === 'robust'
                      ? 'text-up'
                      : backtestResult.walkForward.verdict === 'overfit'
                      ? 'text-down'
                      : ''
                  }`}
                >
                  {backtestResult.walkForward.label} ({backtestResult.walkForward.outOfSamplePnlPct >= 0 ? '+' : ''}
                  {backtestResult.walkForward.outOfSamplePnlPct.toFixed(1)}%)
                </span>
              </div>
            )}
          </div>

          {/* Sub-view Switcher: Equity Curve vs Trades List */}
          <div className="tv-quant-subbar">
            <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
              <button
                className={`tv-wl-chip ${btView === 'equity' ? 'active' : ''}`}
                onClick={() => setBtView('equity')}
              >
                净值曲线
              </button>
              <button
                className={`tv-wl-chip ${btView === 'trades' ? 'active' : ''}`}
                onClick={() => setBtView('trades')}
              >
                逐笔成交 ({backtestResult.trades.length})
              </button>
              <button
                className="tv-btn"
                style={{ height: 22, fontSize: 11, padding: '0 8px' }}
                disabled={candles.length < 30}
                onClick={handleRunOptimizer}
                title="自动网格搜索并按样本外表现 (Walk-Forward 30%) + 夏普排序，防过拟合"
              >
                <Sliders size={11} />
                <span>一键寻优</span>
              </button>
              <button
                className="tv-btn"
                style={{ height: 22, fontSize: 11, padding: '0 8px' }}
                disabled={reviewLoading || backtestResult.trades.length === 0}
                onClick={() => void handleRunAIReview('backtest')}
                title="使用已配置的 AI (L3/L2) 诊断当前回测结果并给出参数优化建议"
              >
                <Sparkles size={11} />
                <span>{reviewLoading ? 'AI 复盘中...' : 'AI 复盘回测'}</span>
              </button>
            </div>
            <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              {activeStrategyMeta.desc} · 含滑点 {strategyConfig.slippageBps}bps
            </span>
          </div>

          {optResults && activeTab === 'backtest' && (
            <div
              style={{
                margin: '4px 10px',
                padding: '6px 8px',
                borderRadius: 6,
                border: '1px solid var(--border)',
                background: 'var(--bg-panel)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-bright)' }}>
                  Walk-Forward 参数寻优 Top {optResults.length}（优先样本外有效，防过拟合）
                </span>
                <button
                  className="tv-btn tv-btn-icon"
                  style={{ width: 20, height: 20 }}
                  onClick={() => setOptResults(null)}
                >
                  <X size={12} />
                </button>
              </div>
              {optResults.length === 0 ? (
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  当前周期成交笔数不足 3 笔，请切换更小周期（如 15m/1H）后再寻优
                </div>
              ) : (
                <table className="tv-quant-table tabular-nums">
                  <thead>
                    <tr>
                      <th>参数组合</th>
                      <th>总收益</th>
                      <th>样本外(30%)</th>
                      <th>胜率 / PF</th>
                      <th>最大回撤</th>
                      <th>验证</th>
                      <th style={{ textAlign: 'right' }}>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {optResults.map((cand, idx) => (
                      <tr key={idx}>
                        <td style={{ fontSize: 11.5 }}>{cand.label}</td>
                        <td className={cand.netProfitPct >= 0 ? 'text-up' : 'text-down'}>
                          {cand.netProfitPct >= 0 ? '+' : ''}
                          {cand.netProfitPct.toFixed(1)}%
                        </td>
                        <td
                          style={{ fontWeight: 700 }}
                          className={cand.outOfSamplePnlPct >= 0 ? 'text-up' : 'text-down'}
                        >
                          {cand.outOfSamplePnlPct >= 0 ? '+' : ''}
                          {cand.outOfSamplePnlPct.toFixed(1)}%
                        </td>
                        <td>
                          {cand.winRate.toFixed(0)}% / {cand.profitFactor.toFixed(2)}
                        </td>
                        <td className="text-down">-{cand.maxDrawdownPct.toFixed(1)}%</td>
                        <td
                          className={
                            cand.verdict === 'robust'
                              ? 'text-up'
                              : cand.verdict === 'overfit'
                              ? 'text-down'
                              : ''
                          }
                        >
                          {cand.verdictLabel}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            className="tv-preset-chip active"
                            onClick={() => {
                              onUpdateStrategy(cand.patch);
                              setOptResults(null);
                            }}
                          >
                            套用
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {(reviewError || reviewResult) && activeTab === 'backtest' && (
            <div
              style={{
                margin: '4px 10px',
                padding: '8px 10px',
                borderRadius: 6,
                border: '1px solid var(--border)',
                background: 'var(--bg-panel)',
                fontSize: 12,
                lineHeight: 1.55,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <span style={{ fontWeight: 700, color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Sparkles size={12} />
                  <span>
                    AI 交易复盘诊断
                    {reviewResult ? ` (${reviewResult.provider} · ${reviewResult.model})` : ''}
                  </span>
                </span>
                <button
                  className="tv-btn tv-btn-icon"
                  style={{ width: 20, height: 20 }}
                  onClick={() => {
                    setReviewResult(null);
                    setReviewError(null);
                  }}
                >
                  <X size={12} />
                </button>
              </div>
              {reviewError ? (
                <div className="text-down">{reviewError}</div>
              ) : (
                <div style={{ whiteSpace: 'pre-wrap', maxHeight: 160, overflowY: 'auto' }}>
                  {reviewResult?.report}
                </div>
              )}
            </div>
          )}

          <div className="tv-quant-scroll">
            {btView === 'equity' ? (
              equitySvg ? (
                <div className="tv-equity-wrap">
                  <svg
                    viewBox={`0 0 ${equitySvg.w} ${equitySvg.h}`}
                    preserveAspectRatio="none"
                    className="tv-equity-svg"
                  >
                    <defs>
                      <linearGradient id="tvEqFill" x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset="0%"
                          stopColor={m.netProfit >= 0 ? '#26a69a' : '#ef5350'}
                          stopOpacity="0.30"
                        />
                        <stop
                          offset="100%"
                          stopColor={m.netProfit >= 0 ? '#26a69a' : '#ef5350'}
                          stopOpacity="0.02"
                        />
                      </linearGradient>
                    </defs>
                    <line
                      x1={0}
                      x2={equitySvg.w}
                      y1={equitySvg.baseY}
                      y2={equitySvg.baseY}
                      stroke="var(--border-strong)"
                      strokeDasharray="4 4"
                      strokeWidth="1"
                    />
                    <path d={equitySvg.areaPath} fill="url(#tvEqFill)" />
                    <path
                      d={equitySvg.linePath}
                      fill="none"
                      stroke={m.netProfit >= 0 ? '#26a69a' : '#ef5350'}
                      strokeWidth="1.8"
                    />
                  </svg>
                  <div className="tv-equity-labels tabular-nums">
                    <span>初始 ${m.initialCapital.toLocaleString()}</span>
                    <span>
                      区间最低 ${equitySvg.minEq.toFixed(0)} · 最高 ${equitySvg.maxEq.toFixed(0)}
                    </span>
                    <span className={m.netProfit >= 0 ? 'text-up' : 'text-down'}>
                      期末 ${m.finalEquity.toFixed(2)}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="tv-quant-empty">当前 K 线数量不足，加载更多行情后即可生成回测曲线</div>
              )
            ) : backtestResult.trades.length === 0 ? (
              <div className="tv-quant-empty">当前参数在已加载 K 线区间内尚未触发完整交易</div>
            ) : (
              <table className="tv-quant-table tabular-nums">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>方向</th>
                    <th>入场时间 / 价格</th>
                    <th>离场时间 / 价格</th>
                    <th>离场原因</th>
                    <th style={{ textAlign: 'right' }}>净盈亏</th>
                  </tr>
                </thead>
                <tbody>
                  {backtestResult.trades.map((tr, idx) => (
                    <tr key={tr.id}>
                      <td>{backtestResult.trades.length - idx}</td>
                      <td>
                        <span className={`tv-badge-market mini ${tr.side === 'long' ? 'crypto' : 'us'}`}>
                          {tr.side === 'long' ? '做多' : '做空'}
                        </span>
                      </td>
                      <td>
                        {fmtTime(tr.entryTime)} · {formatPrice(tr.entryPrice, info.pricePrecision)}
                      </td>
                      <td>
                        {fmtTime(tr.exitTime)} · {formatPrice(tr.exitPrice, info.pricePrecision)}
                      </td>
                      <td>
                        {tr.exitReason === 'stop_loss'
                          ? '触发止损'
                          : tr.exitReason === 'take_profit'
                          ? '触发止盈'
                          : tr.exitReason === 'eod'
                          ? '期末结算'
                          : '策略信号'}
                      </td>
                      <td
                        style={{ textAlign: 'right', fontWeight: 700 }}
                        className={tr.pnl >= 0 ? 'text-up' : 'text-down'}
                      >
                        {fmtUsd(tr.pnl)} ({tr.pnlPct >= 0 ? '+' : ''}
                        {tr.pnlPct.toFixed(2)}%)
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: PAPER TRADING */}
      {activeTab === 'paper' && (
        <div className="tv-quant-body tv-paper-grid">
          {/* Left: Instant Simulated Order Ticket + Auto Strategy Toggle */}
          <div className="tv-paper-ticket">
            <div className="tv-paper-ticket-head">
              <span style={{ fontWeight: 700, fontSize: 12.5, color: 'var(--text-bright)' }}>
                {info.displayCode} 模拟下单
              </span>
              <span className="tabular-nums" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                现价 {currentPrice > 0 ? formatPrice(currentPrice, info.pricePrecision) : '--'}
              </span>
            </div>

            <div className="tv-paper-side-row">
              <button
                className={`tv-paper-side-btn buy ${orderSide === 'long' ? 'active' : ''}`}
                onClick={() => setOrderSide('long')}
              >
                买入做多
              </button>
              <button
                className={`tv-paper-side-btn sell ${orderSide === 'short' ? 'active' : ''}`}
                onClick={() => setOrderSide('short')}
              >
                卖出做空
              </button>
            </div>

            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input
                className="tv-input"
                style={{ height: 28, fontSize: 12 }}
                type="number"
                min={10}
                value={orderUsd}
                onChange={(e) => setOrderUsd(e.target.value)}
                placeholder="下单金额 (USD)"
              />
              <div style={{ display: 'inline-flex', gap: 3 }}>
                {[0.1, 0.25, 0.5, 1].map((frac) => (
                  <button
                    key={frac}
                    className="tv-preset-chip"
                    style={{ padding: '3px 6px' }}
                    onClick={() =>
                      setOrderUsd(Math.max(10, Math.floor(paperAccount.cash * frac)).toString())
                    }
                  >
                    {frac * 100}%
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 5 }}>
              <label className="tv-qparam" style={{ justifyContent: 'space-between' }} title="1x 为现货，2x~20x 为合约杠杆">
                <span>杠杆</span>
                <select
                  className="tv-slot-provider-select"
                  style={{ height: 22, fontSize: 11 }}
                  value={orderLeverage}
                  onChange={(e) => setOrderLeverage(Number(e.target.value) || 1)}
                >
                  {[1, 2, 3, 5, 10, 20].map((lv) => (
                    <option key={lv} value={lv}>
                      {lv}x
                    </option>
                  ))}
                </select>
              </label>
              <label className="tv-qparam" style={{ justifyContent: 'space-between' }}>
                <span>止损%</span>
                <input
                  type="number"
                  step={0.5}
                  min={0}
                  value={orderSlPct}
                  onChange={(e) => setOrderSlPct(e.target.value)}
                />
              </label>
              <label className="tv-qparam" style={{ justifyContent: 'space-between' }}>
                <span>止盈%</span>
                <input
                  type="number"
                  step={0.5}
                  min={0}
                  value={orderTpPct}
                  onChange={(e) => setOrderTpPct(e.target.value)}
                />
              </label>
            </div>

            <button
              className={`tv-btn ${orderSide === 'long' ? 'tv-paper-exec-buy' : 'tv-paper-exec-sell'}`}
              style={{ height: 30, justifyContent: 'center', fontWeight: 700 }}
              disabled={currentPrice <= 0 || paperAccount.cash < 10}
              onClick={handleSubmitOrder}
            >
              <TrendingUp size={13} />
              <span>
                市价{orderSide === 'long' ? '开多' : '开空'} {info.displayCode}
                {orderLeverage > 1 ? ` (${orderLeverage}x合约)` : ''}
              </span>
            </button>

            <div className="tv-paper-auto-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
                <Bot size={13} style={{ color: autoPaperEnabled ? '#26a69a' : 'var(--text-secondary)' }} />
                <span>当前策略自动跟单 ({activeStrategyMeta.shortName})</span>
              </div>
              <button
                role="switch"
                aria-checked={autoPaperEnabled}
                className={`tv-switch ${autoPaperEnabled ? 'on' : ''}`}
                style={{ transform: 'scale(0.82)' }}
                onClick={onToggleAutoPaper}
              >
                <span className="tv-switch-thumb" />
              </button>
            </div>
          </div>

          {/* Right: Paper Account Summary + Open Positions / Trade History */}
          <div className="tv-paper-ledger">
            <div className="tv-paper-acct-bar tabular-nums">
              <div className="tv-paper-stat">
                <span>总净值</span>
                <strong>${paperStats.totalEquity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
              </div>
              <div className="tv-paper-stat">
                <span>可用现金</span>
                <strong>${paperAccount.cash.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
              </div>
              <div className="tv-paper-stat">
                <span>浮动盈亏</span>
                <strong className={paperStats.unrealizedPnl >= 0 ? 'text-up' : 'text-down'}>
                  {fmtUsd(paperStats.unrealizedPnl)}
                </strong>
              </div>
              <div className="tv-paper-stat">
                <span>已实现盈亏</span>
                <strong className={paperAccount.realizedPnl >= 0 ? 'text-up' : 'text-down'}>
                  {fmtUsd(paperAccount.realizedPnl)}
                </strong>
              </div>
              <button
                className="tv-btn active"
                style={{ height: 24, fontSize: 11, marginLeft: 'auto' }}
                disabled={reviewLoading}
                onClick={() => void handleRunAIReview('paper')}
                title="调用 AI 分析模拟盘已平仓交易，诊断亏损原因与参数优化建议"
              >
                <Sparkles size={11} />
                <span>{reviewLoading ? '复盘中...' : 'AI 复盘'}</span>
              </button>
              <button
                className="tv-btn"
                style={{ height: 24, fontSize: 11 }}
                onClick={onResetPaperAccount}
                title="清空持仓并将模拟盘重置为 $100,000"
              >
                <RotateCcw size={11} />
                <span>重置</span>
              </button>
            </div>

            {(reviewError || reviewResult) && activeTab === 'paper' && (
              <div
                style={{
                  margin: '4px 10px',
                  padding: '8px 10px',
                  borderRadius: 6,
                  border: '1px solid var(--border)',
                  background: 'var(--bg-panel)',
                  fontSize: 12,
                  lineHeight: 1.55,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <span style={{ fontWeight: 700, color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Sparkles size={12} />
                    <span>
                      AI 模拟盘深度复盘
                      {reviewResult ? ` (${reviewResult.provider} · ${reviewResult.model})` : ''}
                    </span>
                  </span>
                  <button
                    className="tv-btn tv-btn-icon"
                    style={{ width: 20, height: 20 }}
                    onClick={() => {
                      setReviewResult(null);
                      setReviewError(null);
                    }}
                  >
                    <X size={12} />
                  </button>
                </div>
                {reviewError ? (
                  <div className="text-down">{reviewError}</div>
                ) : (
                  <div style={{ whiteSpace: 'pre-wrap', maxHeight: 150, overflowY: 'auto' }}>
                    {reviewResult?.report}
                  </div>
                )}
              </div>
            )}

            <div className="tv-quant-subbar" style={{ padding: '4px 10px' }}>
              <div style={{ display: 'inline-flex', gap: 6 }}>
                <button
                  className={`tv-wl-chip ${paperView === 'positions' ? 'active' : ''}`}
                  onClick={() => setPaperView('positions')}
                >
                  当前持仓 ({paperAccount.positions.length})
                </button>
                <button
                  className={`tv-wl-chip ${paperView === 'history' ? 'active' : ''}`}
                  onClick={() => setPaperView('history')}
                >
                  成交记录 ({paperAccount.history.length})
                </button>
              </div>
              <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                持仓均价/止盈止损线会自动叠加在 K 线图上 · 按账号云端保存
              </span>
            </div>

            <div className="tv-quant-scroll">
              {paperView === 'positions' ? (
                paperStats.enrichedPositions.length === 0 ? (
                  <div className="tv-quant-empty">
                    暂无模拟持仓，可在左侧市价下单或开启「当前策略自动跟单」
                  </div>
                ) : (
                  <table className="tv-quant-table tabular-nums">
                    <thead>
                      <tr>
                        <th>标的</th>
                        <th>方向</th>
                        <th>数量</th>
                        <th>均价 / 现价</th>
                        <th>止盈 / 止损</th>
                        <th style={{ textAlign: 'right' }}>浮动盈亏</th>
                        <th style={{ textAlign: 'right' }}>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paperStats.enrichedPositions.map(({ pos, livePx, pnl, pnlPct }: {
                        pos: PaperPosition;
                        livePx: number;
                        pnl: number;
                        pnlPct: number;
                      }) => {
                        const pInfo = getSymbolInfo(pos.symbol, pos.market);
                        return (
                          <tr key={pos.id}>
                            <td>
                              <button
                                className="tv-slot-link-btn"
                                onClick={() => onSelectSymbol(pos.symbol, pos.market)}
                              >
                                {pInfo.displayCode}
                              </button>
                            </td>
                            <td>
                              <span
                                className={`tv-badge-market mini ${
                                  pos.side === 'long' ? 'crypto' : 'us'
                                }`}
                              >
                                {pos.side === 'long' ? '多' : '空'}
                                {pos.leverage && pos.leverage > 1 ? `·${pos.leverage}x` : ''}
                                {pos.source === 'strategy' ? '·策' : ''}
                              </span>
                            </td>
                            <td>{pos.qty >= 1 ? pos.qty.toFixed(3) : pos.qty.toFixed(5)}</td>
                            <td>
                              {formatPrice(pos.entryPrice, pInfo.pricePrecision)} /{' '}
                              {formatPrice(livePx, pInfo.pricePrecision)}
                            </td>
                            <td style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                              {pos.takeProfit
                                ? formatPrice(pos.takeProfit, pInfo.pricePrecision)
                                : '-'}
                              {' / '}
                              {pos.stopLoss
                                ? formatPrice(pos.stopLoss, pInfo.pricePrecision)
                                : '-'}
                              {pos.breakevenMoved && (
                                <span style={{ marginLeft: 4, color: '#26a69a', fontWeight: 600 }}>
                                  保本✓
                                </span>
                              )}
                              {!pos.breakevenMoved && pos.trailingStopPct ? (
                                <span style={{ marginLeft: 4, color: '#f59e0b' }}>
                                  追踪{pos.trailingStopPct}%
                                </span>
                              ) : null}
                            </td>
                            <td
                              style={{ textAlign: 'right', fontWeight: 700 }}
                              className={pnl >= 0 ? 'text-up' : 'text-down'}
                            >
                              {fmtUsd(pnl)} ({pnlPct >= 0 ? '+' : ''}
                              {pnlPct.toFixed(2)}%)
                            </td>
                            <td style={{ textAlign: 'right' }}>
                              <button
                                className="tv-preset-chip"
                                onClick={() => onClosePaperPosition(pos.id, '手动市价平仓')}
                              >
                                平仓
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )
              ) : paperAccount.history.length === 0 ? (
                <div className="tv-quant-empty">暂无模拟成交记录</div>
              ) : (
                <table className="tv-quant-table tabular-nums">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>标的</th>
                      <th>动作</th>
                      <th>成交价</th>
                      <th>来源 / 原因</th>
                      <th style={{ textAlign: 'right' }}>盈亏</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paperAccount.history.slice(0, 60).map((rec) => {
                      const rInfo = getSymbolInfo(rec.symbol, rec.market);
                      const actLabel =
                        rec.action === 'open_long'
                          ? '开多'
                          : rec.action === 'close_long'
                          ? '平多'
                          : rec.action === 'open_short'
                          ? '开空'
                          : '平空';
                      return (
                        <tr key={rec.id}>
                          <td>{fmtTime(Math.floor(rec.timestamp / 1000))}</td>
                          <td>{rInfo.displayCode}</td>
                          <td>{actLabel}</td>
                          <td>{formatPrice(rec.price, rInfo.pricePrecision)}</td>
                          <td style={{ color: 'var(--text-secondary)' }}>{rec.reason}</td>
                          <td
                            style={{ textAlign: 'right', fontWeight: 700 }}
                            className={
                              rec.pnl === undefined
                                ? ''
                                : rec.pnl >= 0
                                ? 'text-up'
                                : 'text-down'
                            }
                          >
                            {rec.pnl === undefined
                              ? `-$${rec.fee.toFixed(2)}费`
                              : `${fmtUsd(rec.pnl)} (${(rec.pnlPct ?? 0) >= 0 ? '+' : ''}${(
                                  rec.pnlPct ?? 0
                                ).toFixed(2)}%)`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: 7x24 SERVER-SIDE STRATEGY DAEMON */}
      {activeTab === 'daemon' && (
        <div className="tv-quant-body tv-paper-grid">
          {/* Left: Deploy Current Chart Strategy to 7x24 Server */}
          <div className="tv-paper-ticket">
            <div className="tv-paper-ticket-head">
              <span style={{ fontWeight: 700, fontSize: 12.5, color: 'var(--text-bright)' }}>
                部署到 7×24 后台
              </span>
              <span className="tv-badge-market mini crypto">关网页仍运行</span>
            </div>

            <div
              style={{
                fontSize: 11.5,
                color: 'var(--text-primary)',
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 5,
                padding: '6px 8px',
                lineHeight: 1.45,
              }}
            >
              <div>
                <strong>{info.displayCode}</strong> · {timeframe.toUpperCase()} ·{' '}
                {activeStrategyMeta.shortName}
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                止损 {strategyConfig.stopLossPct}% / 止盈 {strategyConfig.takeProfitPct}% ·{' '}
                {strategyConfig.allowShort ? '多空双向' : '仅做多'}
              </div>
            </div>

            <div className="tv-setting-row" style={{ gap: 6 }}>
              <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>巡检频率</span>
              <select
                className="tv-slot-provider-select"
                style={{ height: 26 }}
                value={deployInterval}
                onChange={(e) => setDeployInterval(Number(e.target.value))}
              >
                <option value={30}>每 30 秒</option>
                <option value={60}>每 1 分钟</option>
                <option value={300}>每 5 分钟</option>
                <option value={900}>每 15 分钟</option>
              </select>
            </div>

            <label className="tv-qparam-check">
              <input
                type="checkbox"
                checked={deployWebhook}
                onChange={(e) => setDeployWebhook(e.target.checked)}
              />
              <span>触发信号自动推送 Webhook</span>
              {!webhookConfigured && (
                <button
                  className="tv-slot-link-btn"
                  style={{ marginLeft: 'auto' }}
                  onClick={onOpenWebhookSettings}
                >
                  去配置
                </button>
              )}
            </label>

            <label className="tv-qparam-check">
              <input
                type="checkbox"
                checked={deployPaper}
                onChange={(e) => setDeployPaper(e.target.checked)}
              />
              <span>触发信号自动执行模拟盘下单</span>
            </label>

            {market === 'crypto' && (
              <div
                style={{
                  padding: '5px 6px',
                  borderRadius: 5,
                  border: deployExchange
                    ? '1px solid rgba(239,83,80,0.55)'
                    : '1px dashed var(--border)',
                  background: deployExchange ? 'rgba(239,83,80,0.06)' : 'transparent',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <label className="tv-qparam-check">
                  <input
                    type="checkbox"
                    checked={deployExchange}
                    onChange={(e) => setDeployExchange(e.target.checked)}
                  />
                  <span style={{ color: deployExchange ? '#ef5350' : undefined, fontWeight: deployExchange ? 700 : 500 }}>
                    自动执行交易所合约下单 ({(settings.exchangeId || 'bybit').toUpperCase()}·
                    {settings.exchangeTestnet !== false ? '测试网' : '实盘'})
                  </span>
                  {!secretStatus.exchangeApiKey?.configured && (
                    <button
                      className="tv-slot-link-btn"
                      style={{ marginLeft: 'auto' }}
                      onClick={() => onChangeTab('exchange')}
                    >
                      配密钥
                    </button>
                  )}
                </label>

                {deployExchange && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4 }}>
                    <label className="tv-qparam" title={`单笔名义上限受全局 $${settings.exchangeMaxOrderUsd ?? 100} 限制`}>
                      <span>名义$</span>
                      <input
                        type="number"
                        min={5}
                        max={settings.exchangeMaxOrderUsd ?? 100}
                        value={deployExUsd}
                        onChange={(e) => setDeployExUsd(e.target.value)}
                      />
                    </label>
                    <select
                      className="tv-slot-provider-select"
                      style={{ height: 22, fontSize: 11 }}
                      value={deployExLev}
                      onChange={(e) => setDeployExLev(Number(e.target.value) || 3)}
                    >
                      {[1, 2, 3, 5, 10, 20].map((lv) => (
                        <option key={lv} value={lv}>
                          {lv}x
                        </option>
                      ))}
                    </select>
                    <select
                      className="tv-slot-provider-select"
                      style={{ height: 22, fontSize: 11 }}
                      value={deployExMargin}
                      onChange={(e) => setDeployExMargin(e.target.value as 'isolated' | 'cross')}
                    >
                      <option value="isolated">逐仓</option>
                      <option value="cross">全仓</option>
                    </select>
                  </div>
                )}
              </div>
            )}

            <label className="tv-qparam-check">
              <input
                type="checkbox"
                checked={deployAiConfirm}
                onChange={(e) => setDeployAiConfirm(e.target.checked)}
              />
              <span>启用 L2/L1 AI 二次复核过滤假突破</span>
            </label>

            <button
              className="tv-btn tv-btn-primary"
              style={{ height: 30, justifyContent: 'center', fontWeight: 700, marginTop: 2 }}
              disabled={daemonBusy}
              onClick={() =>
                onDeployServerTask({
                  intervalSeconds: deployInterval,
                  pushWebhook: deployWebhook,
                  autoPaper: deployPaper,
                  autoExchange: market === 'crypto' ? deployExchange : false,
                  exchangeNotionalUsd: Math.max(5, parseFloat(deployExUsd) || 50),
                  exchangeLeverage: deployExLev,
                  exchangeMarginMode: deployExMargin,
                  requireAiConfirm: deployAiConfirm,
                })
              }
            >
              <Server size={13} />
              <span>部署 {info.displayCode} 到后台运行</span>
            </button>

            {/* Account-level Risk Guardrails + 7x24 Crypto Scanner Auto-Push */}
            <div
              style={{
                marginTop: 6,
                paddingTop: 6,
                borderTop: '1px dashed var(--border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
              }}
            >
              <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-bright)', display: 'flex', alignItems: 'center', gap: 5 }}>
                <ShieldAlert size={12} style={{ color: '#f59e0b' }} />
                <span>账户级风控熔断</span>
                <input
                  type="checkbox"
                  style={{ marginLeft: 'auto' }}
                  checked={portfolioRisk.enabled}
                  onChange={(e) =>
                    onUpdateSettings({
                      portfolioRisk: { ...portfolioRisk, enabled: e.target.checked },
                    })
                  }
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4 }}>
                <label className="tv-qparam" title="最大同时持仓数量（防同向山寨连环爆损）">
                  <span>上限</span>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={portfolioRisk.maxOpenPositions}
                    onChange={(e) =>
                      onUpdateSettings({
                        portfolioRisk: {
                          ...portfolioRisk,
                          maxOpenPositions: Math.max(0, Number(e.target.value) || 0),
                        },
                      })
                    }
                  />
                </label>
                <label className="tv-qparam" title="UTC 单日已实现亏损达此百分比自动熔断">
                  <span>日损%</span>
                  <input
                    type="number"
                    step={0.5}
                    min={0}
                    max={30}
                    value={portfolioRisk.dailyLossLimitPct}
                    onChange={(e) =>
                      onUpdateSettings({
                        portfolioRisk: {
                          ...portfolioRisk,
                          dailyLossLimitPct: Math.max(0, Number(e.target.value) || 0),
                        },
                      })
                    }
                  />
                </label>
                <label className="tv-qparam" title="连续止损笔数触发冷静期/仓位减半">
                  <span>连亏</span>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={portfolioRisk.maxConsecutiveLosses}
                    onChange={(e) =>
                      onUpdateSettings({
                        portfolioRisk: {
                          ...portfolioRisk,
                          maxConsecutiveLosses: Math.max(0, Number(e.target.value) || 0),
                        },
                      })
                    }
                  />
                </label>
              </div>

              <label className="tv-qparam-check" style={{ marginTop: 2 }}>
                <input
                  type="checkbox"
                  checked={Boolean(settings.cryptoScannerAutoPush)}
                  onChange={(e) => onUpdateSettings({ cryptoScannerAutoPush: e.target.checked })}
                />
                <span>雷达 7×24 自动推送 (Alpha≥{settings.cryptoScannerMinScore ?? 85})</span>
              </label>
            </div>
          </div>

          {/* Right: Daemon Status + Deployed Tasks / Signal Logs */}
          <div className="tv-paper-ledger">
            <div className="tv-paper-acct-bar tabular-nums">
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                <span className={`tv-dot ${daemonStats?.running ? 'live' : 'error'}`} />
                <strong style={{ color: 'var(--text-bright)' }}>
                  {daemonStats?.running ? '服务端守护进程运行中' : '未连接守护进程'}
                </strong>
              </div>
              <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                累计巡检 {daemonStats?.tickCount ?? 0} 次
                {daemonStats?.lastTickAt ? ` · 上次 ${fmtTime(daemonStats.lastTickAt)}` : ''}
              </span>
              <div style={{ marginLeft: 'auto', display: 'inline-flex', gap: 6 }}>
                <button
                  className="tv-btn active"
                  style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                  disabled={daemonBusy || serverTasks.filter((t) => t.enabled).length === 0}
                  onClick={() => onRunServerTasksNow()}
                >
                  <RefreshCw size={11} className={daemonBusy ? 'tv-spin' : ''} />
                  <span>{daemonBusy ? '巡检中...' : '立即巡检全部'}</span>
                </button>
              </div>
            </div>

            <div className="tv-quant-subbar" style={{ padding: '4px 10px' }}>
              <div style={{ display: 'inline-flex', gap: 6 }}>
                <button
                  className={`tv-wl-chip ${daemonView === 'tasks' ? 'active' : ''}`}
                  onClick={() => setDaemonView('tasks')}
                >
                  后台策略任务 ({serverTasks.length})
                </button>
                <button
                  className={`tv-wl-chip ${daemonView === 'events' ? 'active' : ''}`}
                  onClick={() => setDaemonView('events')}
                >
                  触发日志 ({serverEvents.length})
                </button>
              </div>
              {daemonView === 'events' && serverEvents.length > 0 && (
                <button
                  className="tv-slot-link-btn"
                  onClick={onClearServerEvents}
                  style={{ color: 'var(--text-secondary)' }}
                >
                  清空日志
                </button>
              )}
            </div>

            <div className="tv-quant-scroll">
              {daemonView === 'tasks' ? (
                serverTasks.length === 0 ? (
                  <div className="tv-quant-empty">
                    尚未部署后台策略。先在「策略回测」里调好参数，再点左侧「部署到后台运行」，关闭浏览器后服务端仍会 7×24 盯盘并推送 Webhook。
                  </div>
                ) : (
                  <table className="tv-quant-table tabular-nums">
                    <thead>
                      <tr>
                        <th>标的 / 周期</th>
                        <th>策略</th>
                        <th>上次巡检 / 信号</th>
                        <th>动作配置</th>
                        <th style={{ textAlign: 'right' }}>控制</th>
                      </tr>
                    </thead>
                    <tbody>
                      {serverTasks.map((task) => {
                        const tInfo = getSymbolInfo(task.symbol, task.market);
                        const stratName =
                          STRATEGY_LIST.find((s) => s.id === task.strategy.strategyId)?.shortName ??
                          task.strategy.strategyId;
                        return (
                          <tr key={task.id} style={{ opacity: task.enabled ? 1 : 0.55 }}>
                            <td>
                              <button
                                className="tv-slot-link-btn"
                                onClick={() => onSelectSymbol(task.symbol, task.market)}
                              >
                                {tInfo.displayCode}
                              </button>{' '}
                              <span style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                                {task.timeframe.toUpperCase()} · {task.intervalSeconds}s
                              </span>
                            </td>
                            <td>{stratName}</td>
                            <td>
                              {task.lastError ? (
                                <span style={{ color: '#ef5350' }} title={task.lastError}>
                                  ✕ {task.lastError.slice(0, 26)}
                                </span>
                              ) : task.lastCheckedAt ? (
                                <span>
                                  {task.lastPrice
                                    ? formatPrice(task.lastPrice, tInfo.pricePrecision)
                                    : ''}{' '}
                                  · {task.lastReason || task.lastSignal || '已检查'}
                                </span>
                              ) : (
                                <span style={{ color: 'var(--text-secondary)' }}>等待首次巡检</span>
                              )}
                            </td>
                            <td style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                              {[
                                task.pushWebhook ? 'Webhook' : '',
                                task.autoPaper ? '模拟盘' : '',
                                task.autoExchange
                                  ? `⚡实盘${task.exchangeLeverage ?? 3}x/$${task.exchangeNotionalUsd ?? 50}`
                                  : '',
                                task.requireAiConfirm ? 'AI复核' : '',
                              ]
                                .filter(Boolean)
                                .join(' + ') || '仅记录'}
                            </td>
                            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <button
                                className="tv-preset-chip"
                                style={{ marginRight: 4 }}
                                disabled={daemonBusy}
                                onClick={() => onRunServerTasksNow(task.id)}
                                title="立即拉取实时 K 线巡检此策略"
                              >
                                <Play size={10} style={{ display: 'inline', verticalAlign: '-1px' }} /> 测
                              </button>
                              <button
                                className={`tv-preset-chip ${task.enabled ? 'active' : ''}`}
                                style={{ marginRight: 4 }}
                                onClick={() => onToggleServerTask(task.id)}
                              >
                                {task.enabled ? '运行中' : '已暂停'}
                              </button>
                              <button
                                className="tv-preset-chip"
                                onClick={() => onDeleteServerTask(task.id)}
                                title="删除此后台任务"
                              >
                                <Trash2 size={10} style={{ display: 'inline', verticalAlign: '-1px' }} />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )
              ) : serverEvents.length === 0 ? (
                <div className="tv-quant-empty">暂无后台触发信号日志（策略触发买卖信号或止盈止损时自动记录）</div>
              ) : (
                <table className="tv-quant-table tabular-nums">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>标的</th>
                      <th>信号 / 价格</th>
                      <th>触发逻辑</th>
                      <th>模拟盘 / Webhook</th>
                    </tr>
                  </thead>
                  <tbody>
                    {serverEvents.map((ev) => {
                      const eInfo = getSymbolInfo(ev.symbol, ev.market);
                      return (
                        <tr key={ev.id}>
                          <td>{fmtTime(Math.floor(ev.timestamp / 1000))}</td>
                          <td>
                            {eInfo.displayCode} {ev.timeframe.toUpperCase()}
                          </td>
                          <td className={ev.signal === 'buy' ? 'text-up' : 'text-down'} style={{ fontWeight: 700 }}>
                            {ev.signal === 'buy' ? '买入' : '卖出'} @{' '}
                            {formatPrice(ev.price, eInfo.pricePrecision)}
                          </td>
                          <td>{ev.reason}</td>
                          <td style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                            {[ev.paperAction, ev.webhookStatus].filter(Boolean).join(' · ') || '-'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: CRYPTO DERIVATIVES ALPHA SCANNER + MACRO BAR */}
      {activeTab === 'scanner' && (
        <div className="tv-quant-body">
          {macroOverview && (
            <div className="tv-quant-kpis tabular-nums" style={{ padding: '5px 10px' }}>
              {macroOverview.fearGreed && (
                <div className="tv-qkpi">
                  <span className="tv-qkpi-lbl">恐慌贪婪指数 (F&G)</span>
                  <span
                    className={`tv-qkpi-val ${
                      macroOverview.fearGreed.value <= 25
                        ? 'text-down'
                        : macroOverview.fearGreed.value >= 75
                        ? 'text-up'
                        : ''
                    }`}
                  >
                    {macroOverview.fearGreed.value} · {macroOverview.fearGreed.zhLabel}
                  </span>
                </div>
              )}
              <div className="tv-qkpi" title={macroOverview.regime.hint}>
                <span className="tv-qkpi-lbl">市场结构阶段</span>
                <span className="tv-qkpi-val">{macroOverview.regime.label}</span>
              </div>
              <div className="tv-qkpi">
                <span className="tv-qkpi-lbl">BTC vs 山寨中位数</span>
                <span className="tv-qkpi-val">
                  BTC {macroOverview.regime.btcChange24h >= 0 ? '+' : ''}
                  {macroOverview.regime.btcChange24h.toFixed(2)}% / Alt{' '}
                  {macroOverview.regime.altMedianChange24h >= 0 ? '+' : ''}
                  {macroOverview.regime.altMedianChange24h.toFixed(2)}%
                </span>
              </div>
              <div className="tv-qkpi">
                <span className="tv-qkpi-lbl">BTC 持仓占比 / 均费率</span>
                <span className="tv-qkpi-val">
                  {macroOverview.regime.btcOiSharePct.toFixed(1)}% ·{' '}
                  {macroOverview.regime.avgFundingPct >= 0 ? '+' : ''}
                  {macroOverview.regime.avgFundingPct.toFixed(4)}%
                </span>
              </div>
            </div>
          )}

          <div className="tv-quant-subbar" style={{ padding: '6px 10px' }}>
            <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              {(
                [
                  { id: 'all', label: '全部高流动' },
                  { id: 'short_squeeze', label: '🔥 逼空预警' },
                  { id: 'momentum_breakout', label: '⚡ 资金突破' },
                  { id: 'crowded_long', label: '⚠️ 多头过热' },
                  { id: 'oversold_flush', label: '🧊 超跌极值' },
                ] as Array<{ id: 'all' | CryptoAlphaTag; label: string }>
              ).map((f) => (
                <button
                  key={f.id}
                  className={`tv-wl-chip ${scannerFilter === f.id ? 'active' : ''}`}
                  onClick={() => setScannerFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
              <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                {scannerProvider
                  ? `数据源: ${scannerProvider.toUpperCase()} 永续 · 已扫 ${scannerTotal} 活跃合约`
                  : '实时扫描永续合约资金费率、持仓量 OI 与动量异动'}
              </span>
              <button
                className="tv-btn active"
                style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                disabled={scannerLoading}
                onClick={() => void loadCryptoScanner(true)}
              >
                <RefreshCw size={11} />
                <span>{scannerLoading ? '扫描中...' : '刷新扫描'}</span>
              </button>
            </div>
          </div>

          <div className="tv-quant-scroll">
            {scannerError ? (
              <div className="tv-quant-empty text-down">{scannerError}</div>
            ) : scannerLoading && scannerItems.length === 0 ? (
              <div className="tv-quant-empty">正在扫描全市场永续合约资金费率与持仓量...</div>
            ) : (
              (() => {
                const filtered =
                  scannerFilter === 'all'
                    ? scannerItems
                    : scannerItems.filter((it) => it.tag === scannerFilter);
                if (filtered.length === 0) {
                  return (
                    <div className="tv-quant-empty">
                      当前过滤条件下暂无异动合约（可切换「全部高流动」查看所有活跃币种）
                    </div>
                  );
                }
                return (
                  <table className="tv-quant-table tabular-nums">
                    <thead>
                      <tr>
                        <th>合约标的</th>
                        <th>标记价</th>
                        <th>24h 涨跌</th>
                        <th>资金费率 (8h / 年化)</th>
                        <th>永续基差</th>
                        <th>未平仓 OI</th>
                        <th>24h 成交额</th>
                        <th>Alpha 评分</th>
                        <th>结构异动信号</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((item) => {
                        const fmtM = (usd: number) =>
                          usd >= 1e9
                            ? `$${(usd / 1e9).toFixed(2)}B`
                            : `$${(usd / 1e6).toFixed(1)}M`;
                        return (
                          <tr key={item.symbol}>
                            <td>
                              <button
                                className="tv-slot-link-btn"
                                style={{ fontWeight: 700 }}
                                onClick={() => onSelectSymbol(item.symbol, 'crypto')}
                                title="点击切换主图查看该标的 K 线"
                              >
                                {item.symbol.replace(/USDT$/, '/USDT')}
                              </button>
                            </td>
                            <td>
                              {item.markPrice >= 100
                                ? item.markPrice.toFixed(2)
                                : item.markPrice >= 1
                                ? item.markPrice.toFixed(4)
                                : item.markPrice.toFixed(6)}
                            </td>
                            <td className={item.change24hPct >= 0 ? 'text-up' : 'text-down'}>
                              {item.change24hPct >= 0 ? '+' : ''}
                              {item.change24hPct.toFixed(2)}%
                            </td>
                            <td
                              className={
                                item.fundingPct <= -0.015
                                  ? 'text-up'
                                  : item.fundingPct >= 0.04
                                  ? 'text-down'
                                  : ''
                              }
                            >
                              {item.fundingPct >= 0 ? '+' : ''}
                              {item.fundingPct.toFixed(4)}% ({item.fundingAnnualizedPct >= 0 ? '+' : ''}
                              {item.fundingAnnualizedPct.toFixed(0)}%)
                            </td>
                            <td
                              className={
                                (item.basisPct ?? 0) <= -0.08
                                  ? 'text-up'
                                  : (item.basisPct ?? 0) >= 0.1
                                  ? 'text-down'
                                  : ''
                              }
                            >
                              {(item.basisPct ?? 0) >= 0 ? '+' : ''}
                              {(item.basisPct ?? 0).toFixed(2)}%
                            </td>
                            <td>{fmtM(item.openInterestUsd)}</td>
                            <td>{fmtM(item.volume24hUsd)}</td>
                            <td style={{ fontWeight: 700 }}>{item.alphaScore}</td>
                            <td style={{ fontSize: 11.5 }}>
                              <span style={{ fontWeight: 600, marginRight: 6 }}>{item.tagLabel}</span>
                              <span style={{ color: 'var(--text-secondary)' }}>{item.rationale}</span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                );
              })()
            )}
          </div>
        </div>
      )}

      {/* TAB 4.5: GOLDEN DOG (ON-CHAIN MEME COIN RADAR + SECURITY AUDIT + AI) */}
      {activeTab === 'meme' && (
        <div className="tv-quant-body">
          <div className="tv-quant-subbar" style={{ padding: '6px 10px', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'inline-flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
              {(
                [
                  { id: 'all', label: '全部链' },
                  { id: 'solana', label: 'Solana' },
                  { id: 'bsc', label: 'BSC' },
                  { id: 'base', label: 'Base' },
                  { id: 'ethereum', label: 'ETH' },
                ] as Array<{ id: 'all' | 'solana' | 'bsc' | 'base' | 'ethereum'; label: string }>
              ).map((c) => (
                <button
                  key={c.id}
                  className={`tv-wl-chip ${memeChain === c.id ? 'active' : ''}`}
                  onClick={() => {
                    setMemeChain(c.id);
                    void loadMemeRadar(c.id, false);
                  }}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginLeft: 'auto' }}>
              <input
                className="tv-input"
                style={{ height: 24, width: 220, fontSize: 11.5 }}
                value={memeSearchQuery}
                onChange={(e) => setMemeSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleInspectMeme(memeSearchQuery);
                }}
                placeholder="粘贴合约地址 (CA) 或币名体检..."
              />
              <button
                className="tv-btn tv-btn-primary"
                style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                disabled={memeInspecting || !memeSearchQuery.trim()}
                onClick={() => void handleInspectMeme(memeSearchQuery)}
              >
                <Search size={11} />
                <span>{memeInspecting ? '体检中...' : '查盘体检'}</span>
              </button>
              <button
                className="tv-btn active"
                style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                disabled={memeLoading}
                onClick={() => void loadMemeRadar(memeChain, true)}
              >
                <RefreshCw size={11} />
                <span>{memeLoading ? '扫描中...' : '刷新热盘'}</span>
              </button>
            </div>
          </div>

          {memeError && (
            <div style={{ padding: '4px 10px', fontSize: 11.5 }} className="text-down">
              ✕ {memeError}
            </div>
          )}

          {/* Selected / Inspected Token Security & AI Audit Card */}
          {memeInspectRes && (
            <div
              style={{
                margin: '4px 10px',
                padding: '8px 10px',
                borderRadius: 6,
                border: `1px solid ${
                  memeInspectRes.security.safeLevel === 'danger'
                    ? 'rgba(239,83,80,0.6)'
                    : memeInspectRes.security.safeLevel === 'warn'
                    ? 'rgba(245,158,11,0.5)'
                    : 'rgba(38,166,154,0.5)'
                }`,
                background: 'var(--bg-panel)',
                fontSize: 11.5,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 13, color: 'var(--text-bright)' }}>
                    {memeInspectRes.token.symbol}
                  </strong>
                  <span className="tv-badge-market mini crypto">
                    {memeInspectRes.token.chainId.toUpperCase()} · {memeInspectRes.token.dexId}
                  </span>
                  <span style={{ fontWeight: 700 }}>
                    {memeInspectRes.token.tagLabel} · 评分 {memeInspectRes.token.goldenScore}
                  </span>
                  <span
                    className={
                      memeInspectRes.security.safeLevel === 'danger'
                        ? 'text-down'
                        : memeInspectRes.security.safeLevel === 'safe'
                        ? 'text-up'
                        : ''
                    }
                    style={{ fontWeight: 600 }}
                  >
                    {memeInspectRes.security.summary}
                  </span>
                </div>

                <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                  <button
                    className="tv-preset-chip"
                    onClick={() => {
                      navigator.clipboard?.writeText(memeInspectRes.token.tokenAddress);
                      setMemeCopiedCa(true);
                      setTimeout(() => setMemeCopiedCa(false), 1500);
                    }}
                  >
                    {memeCopiedCa ? '已复制 CA ✓' : '复制 CA'}
                  </button>
                  {memeInspectRes.token.gmgnUrl && (
                    <a
                      href={memeInspectRes.token.gmgnUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="tv-preset-chip"
                      style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                    >
                      <span>GMGN</span>
                      <ExternalLink size={10} />
                    </a>
                  )}
                  {memeInspectRes.token.dexUrl && (
                    <a
                      href={memeInspectRes.token.dexUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="tv-preset-chip"
                      style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                    >
                      <span>DexScreener</span>
                      <ExternalLink size={10} />
                    </a>
                  )}
                  <button
                    className="tv-btn active"
                    style={{ height: 22, fontSize: 11, padding: '0 8px' }}
                    disabled={memeAiLoading}
                    onClick={() => void handleRunMemeAiAudit()}
                  >
                    <Sparkles size={11} />
                    <span>{memeAiLoading ? '研判中...' : 'AI 冲狗研判'}</span>
                  </button>
                  <button
                    className="tv-btn tv-btn-icon"
                    style={{ width: 20, height: 20 }}
                    onClick={() => {
                      setMemeInspectRes(null);
                      setMemeAiReport(null);
                    }}
                  >
                    <X size={12} />
                  </button>
                </div>
              </div>

              <div
                className="tabular-nums"
                style={{
                  display: 'flex',
                  gap: 14,
                  flexWrap: 'wrap',
                  marginTop: 5,
                  color: 'var(--text-secondary)',
                }}
              >
                <span>现价: ${memeInspectRes.token.priceUsd.toPrecision(4)}</span>
                <span>池子: ${(memeInspectRes.token.liquidityUsd / 1000).toFixed(1)}K</span>
                <span>FDV: ${(memeInspectRes.token.fdv / 1000).toFixed(0)}K</span>
                <span>
                  1H 买卖: {memeInspectRes.token.buysH1}/{memeInspectRes.token.sellsH1} (
                  {memeInspectRes.token.buySellRatio1h.toFixed(2)}x)
                </span>
                <span>
                  税率: 买{memeInspectRes.security.buyTaxPct}% / 卖{memeInspectRes.security.sellTaxPct}%
                </span>
                {memeInspectRes.security.lpLockedPct !== null && (
                  <span>LP锁仓: {memeInspectRes.security.lpLockedPct.toFixed(0)}%</span>
                )}
                {memeInspectRes.security.top10Pct !== null && (
                  <span>Top10持仓: {memeInspectRes.security.top10Pct}%</span>
                )}
              </div>

              {memeInspectRes.security.risks.length > 0 && (
                <div style={{ marginTop: 4, color: '#f59e0b' }}>
                  风险项：{memeInspectRes.security.risks.join(' · ')}
                </div>
              )}

              {memeAiReport && (
                <div
                  style={{
                    marginTop: 6,
                    paddingTop: 6,
                    borderTop: '1px dashed var(--border)',
                    whiteSpace: 'pre-wrap',
                    maxHeight: 130,
                    overflowY: 'auto',
                    lineHeight: 1.5,
                  }}
                >
                  <div style={{ fontWeight: 700, color: 'var(--accent)', marginBottom: 2 }}>
                    AI 研判 ({memeAiReport.provider} · {memeAiReport.model})：
                  </div>
                  {memeAiReport.report}
                </div>
              )}
            </div>
          )}

          <div className="tv-quant-scroll">
            {memeLoading && memeItems.length === 0 ? (
              <div className="tv-quant-empty">
                正在扫描 Solana / BSC / Base / ETH 链上热盘与资金流...
              </div>
            ) : memeItems.length === 0 ? (
              <div className="tv-quant-empty">暂无链上热盘数据，可点击右上角「刷新热盘」或直接粘贴 CA 查盘</div>
            ) : (
              <table className="tv-quant-table tabular-nums">
                <thead>
                  <tr>
                    <th>链 / 币名</th>
                    <th>现价 / 池龄</th>
                    <th>5m / 1H 涨跌</th>
                    <th>FDV / 池子</th>
                    <th>1H 成交 / 买卖比</th>
                    <th>金狗分</th>
                    <th>盘口信号</th>
                    <th style={{ textAlign: 'right' }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {memeItems.map((item) => {
                    const fmtK = (usd: number) =>
                      usd >= 1e6
                        ? `$${(usd / 1e6).toFixed(2)}M`
                        : `$${(usd / 1e3).toFixed(1)}K`;
                    const ageTxt =
                      item.ageHours === null
                        ? '-'
                        : item.ageHours < 1
                        ? `${Math.max(1, Math.round(item.ageHours * 60))}m`
                        : item.ageHours < 48
                        ? `${item.ageHours.toFixed(1)}h`
                        : `${(item.ageHours / 24).toFixed(0)}d`;
                    return (
                      <tr key={`${item.chainId}_${item.tokenAddress}`}>
                        <td>
                          <span className="tv-badge-market mini crypto" style={{ marginRight: 5 }}>
                            {item.chainId === 'solana'
                              ? 'SOL'
                              : item.chainId === 'ethereum'
                              ? 'ETH'
                              : item.chainId.toUpperCase()}
                          </span>
                          <strong style={{ color: 'var(--text-bright)' }}>{item.symbol}</strong>
                        </td>
                        <td>
                          ${item.priceUsd < 0.01 ? item.priceUsd.toExponential(2) : item.priceUsd.toPrecision(4)}
                          <span style={{ marginLeft: 5, fontSize: 10.5, color: 'var(--text-secondary)' }}>
                            {ageTxt}
                          </span>
                        </td>
                        <td>
                          <span className={item.chgM5 >= 0 ? 'text-up' : 'text-down'}>
                            {item.chgM5 >= 0 ? '+' : ''}
                            {item.chgM5.toFixed(1)}%
                          </span>
                          {' / '}
                          <span className={item.chgH1 >= 0 ? 'text-up' : 'text-down'}>
                            {item.chgH1 >= 0 ? '+' : ''}
                            {item.chgH1.toFixed(1)}%
                          </span>
                        </td>
                        <td>
                          {fmtK(item.fdv)} / {fmtK(item.liquidityUsd)}
                        </td>
                        <td>
                          {fmtK(item.volH1)} ·{' '}
                          <span className={item.buySellRatio1h >= 1.2 ? 'text-up' : 'text-down'}>
                            {item.buySellRatio1h.toFixed(2)}x
                          </span>
                        </td>
                        <td
                          style={{ fontWeight: 700 }}
                          className={
                            item.goldenScore >= 75
                              ? 'text-up'
                              : item.goldenScore <= 35
                              ? 'text-down'
                              : ''
                          }
                        >
                          {item.goldenScore}
                        </td>
                        <td style={{ fontSize: 11.5 }}>
                          <span style={{ fontWeight: 600, marginRight: 5 }}>{item.tagLabel}</span>
                          <span style={{ color: 'var(--text-secondary)' }}>{item.rationale}</span>
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <button
                            className="tv-preset-chip active"
                            style={{ marginRight: 4 }}
                            disabled={memeInspecting}
                            onClick={() => void handleInspectMeme(item.tokenAddress)}
                          >
                            体检
                          </button>
                          {item.gmgnUrl && (
                            <a
                              href={item.gmgnUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="tv-preset-chip"
                              style={{ textDecoration: 'none' }}
                            >
                              GMGN
                            </a>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: ENCRYPTED EXCHANGE LIVE / TESTNET BRIDGE */}
      {activeTab === 'exchange' && (
        <div className="tv-quant-body tv-paper-grid">
          {/* Left: Exchange Config + Encrypted Keys + Capped Confirmed Order Ticket */}
          <div className="tv-paper-ticket" style={{ gap: 6, overflowY: 'auto' }}>
            <div className="tv-paper-ticket-head">
              <span style={{ fontWeight: 700, fontSize: 12.5, color: 'var(--text-bright)' }}>
                交易所桥接（AES-256 加密）
              </span>
              <span style={{ fontSize: 11, color: settings.exchangeTestnet !== false ? '#26a69a' : '#ef5350', fontWeight: 700 }}>
                {settings.exchangeTestnet !== false ? '测试网安全模式' : '⚠ 实盘模式'}
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              <select
                className="tv-slot-provider-select"
                style={{ height: 26 }}
                value={settings.exchangeId || 'bybit'}
                onChange={(e) => onUpdateSettings({ exchangeId: e.target.value as ExchangeId })}
              >
                <option value="binance">Binance 币安永续</option>
                <option value="bybit">Bybit v5 永续</option>
                <option value="okx">OKX v5 永续</option>
                <option value="gate">Gate.io v4 永续</option>
              </select>

              <label className="tv-qparam" title="服务端强制单笔下单金额上限，超限自动拦截">
                <span>限额$</span>
                <input
                  type="number"
                  min={5}
                  max={50000}
                  value={settings.exchangeMaxOrderUsd ?? 100}
                  onChange={(e) =>
                    onUpdateSettings({
                      exchangeMaxOrderUsd: Math.max(5, Number(e.target.value) || 100),
                    })
                  }
                />
              </label>
            </div>

            <label className="tv-qparam-check">
              <input
                type="checkbox"
                checked={settings.exchangeTestnet !== false}
                onChange={(e) => onUpdateSettings({ exchangeTestnet: e.target.checked })}
              />
              <span>使用测试网 / 模拟盘环境（强烈建议先开测试网）</span>
            </label>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <input
                className="tv-input"
                style={{ height: 26, fontSize: 11.5 }}
                type="password"
                value={exKeyDraft}
                onChange={(e) => setExKeyDraft(e.target.value)}
                placeholder={
                  secretStatus.exchangeApiKey?.configured
                    ? `API Key 已保存 (${secretStatus.exchangeApiKey.masked})`
                    : '输入交易所 API Key...'
                }
              />
              <input
                className="tv-input"
                style={{ height: 26, fontSize: 11.5 }}
                type="password"
                value={exSecretDraft}
                onChange={(e) => setExSecretDraft(e.target.value)}
                placeholder={
                  secretStatus.exchangeApiSecret?.configured
                    ? `API Secret 已保存 (${secretStatus.exchangeApiSecret.masked})`
                    : '输入交易所 API Secret...'
                }
              />
              {(settings.exchangeId || 'bybit') === 'okx' && (
                <input
                  className="tv-input"
                  style={{ height: 26, fontSize: 11.5 }}
                  type="password"
                  value={exPassDraft}
                  onChange={(e) => setExPassDraft(e.target.value)}
                  placeholder={
                    secretStatus.exchangePassphrase?.configured
                      ? `Passphrase 已保存 (${secretStatus.exchangePassphrase.masked})`
                      : 'OKX API Passphrase...'
                  }
                />
              )}
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  className="tv-btn tv-btn-primary"
                  style={{ height: 26, fontSize: 11.5, flex: 1, justifyContent: 'center' }}
                  disabled={
                    exSaving || (!exKeyDraft.trim() && !exSecretDraft.trim() && !exPassDraft.trim())
                  }
                  onClick={() => void handleSaveExchangeSecrets()}
                >
                  {exSaving ? '保存中...' : '加密保存密钥'}
                </button>
                {secretStatus.exchangeApiKey?.configured && (
                  <button
                    className="tv-btn"
                    style={{ height: 26, fontSize: 11 }}
                    onClick={async () => {
                      await onDeleteSecret('exchangeApiKey');
                      await onDeleteSecret('exchangeApiSecret');
                      await onDeleteSecret('exchangePassphrase');
                      setExSnapshot(null);
                      setExNotice('已清除交易所密钥');
                    }}
                  >
                    清除
                  </button>
                )}
              </div>
            </div>

            {/* Capped Manual Confirmed Futures Order Ticket */}
            <div style={{ borderTop: '1px dashed var(--border)', paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 5 }}>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-bright)' }}>
                永续合约下单 · {info.displayCode} (名义上限 ${settings.exchangeMaxOrderUsd ?? 100})
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4 }}>
                <select
                  className="tv-slot-provider-select"
                  style={{ height: 24, fontSize: 11 }}
                  value={exMarginMode}
                  onChange={(e) => setExMarginMode(e.target.value as 'isolated' | 'cross')}
                >
                  <option value="isolated">逐仓 Isolated</option>
                  <option value="cross">全仓 Cross</option>
                </select>
                <select
                  className="tv-slot-provider-select"
                  style={{ height: 24, fontSize: 11 }}
                  value={exLeverage}
                  onChange={(e) => setExLeverage(Number(e.target.value) || 5)}
                >
                  {[1, 2, 3, 5, 10, 20].map((lv) => (
                    <option key={lv} value={lv}>
                      {lv}x 杠杆
                    </option>
                  ))}
                </select>
                <select
                  className="tv-slot-provider-select"
                  style={{ height: 24, fontSize: 11 }}
                  value={exOrderType}
                  onChange={(e) => setExOrderType(e.target.value as 'market' | 'limit')}
                >
                  <option value="market">市价单</option>
                  <option value="limit">限价单</option>
                </select>
              </div>
              <div className="tv-seg-group" style={{ width: '100%' }}>
                <button
                  className={`tv-seg-btn ${exOrderSide === 'long' ? 'active' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => setExOrderSide('long')}
                >
                  开多 (Long)
                </button>
                <button
                  className={`tv-seg-btn ${exOrderSide === 'short' ? 'active' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => setExOrderSide('short')}
                >
                  开空 (Short)
                </button>
              </div>
              {exOrderType === 'limit' && (
                <input
                  className="tv-input"
                  style={{ height: 24, fontSize: 11.5 }}
                  type="number"
                  step="any"
                  value={exLimitPrice}
                  onChange={(e) => setExLimitPrice(e.target.value)}
                  placeholder={`限价委托价格（当前约 ${currentPrice.toPrecision(5)}）`}
                />
              )}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4 }}>
                <label className="tv-qparam" title="合约名义价值（保证金 = 名义价值 / 杠杆）">
                  <span>名义$</span>
                  <input
                    type="number"
                    min={5}
                    value={exOrderUsd}
                    onChange={(e) => setExOrderUsd(e.target.value)}
                  />
                </label>
                <label className="tv-qparam">
                  <span>止损%</span>
                  <input
                    type="number"
                    step={0.5}
                    min={0}
                    value={exOrderSlPct}
                    onChange={(e) => setExOrderSlPct(e.target.value)}
                  />
                </label>
                <label className="tv-qparam">
                  <span>止盈%</span>
                  <input
                    type="number"
                    step={0.5}
                    min={0}
                    value={exOrderTpPct}
                    onChange={(e) => setExOrderTpPct(e.target.value)}
                  />
                </label>
              </div>
              <label className="tv-qparam-check">
                <input
                  type="checkbox"
                  checked={exOrderConfirm}
                  onChange={(e) => setExOrderConfirm(e.target.checked)}
                />
                <span>我已人工核对价格、{exLeverage}x 杠杆与风险，确认发单</span>
              </label>
              <button
                className={`tv-btn ${exOrderSide === 'long' ? 'tv-paper-exec-buy' : 'tv-paper-exec-sell'}`}
                style={{ height: 28, justifyContent: 'center', fontWeight: 700 }}
                disabled={exOrdering || !exOrderConfirm || currentPrice <= 0}
                onClick={() => void handlePlaceExchangeOrder()}
              >
                {exOrdering
                  ? '发单中...'
                  : `确认 ${exLeverage}x ${exOrderSide === 'long' ? '开多' : '开空'} $${exOrderUsd}`}
              </button>
            </div>
          </div>

          {/* Right: Live/Testnet Account Balance, Open Positions, Recent Fills + AI Review */}
          <div className="tv-paper-ledger">
            <div className="tv-paper-acct-bar tabular-nums">
              <div className="tv-paper-stat">
                <span>账户总净值</span>
                <strong>
                  {exSnapshot ? `$${exSnapshot.totalEquity.toFixed(2)}` : '--'}
                </strong>
              </div>
              <div className="tv-paper-stat">
                <span>可用保证金</span>
                <strong>
                  {exSnapshot ? `$${exSnapshot.availableUsd.toFixed(2)}` : '--'}
                </strong>
              </div>
              <div className="tv-paper-stat">
                <span>未实现盈亏</span>
                <strong
                  className={
                    !exSnapshot ? '' : exSnapshot.unrealizedPnl >= 0 ? 'text-up' : 'text-down'
                  }
                >
                  {exSnapshot ? fmtUsd(exSnapshot.unrealizedPnl) : '--'}
                </strong>
              </div>

              <div style={{ marginLeft: 'auto', display: 'inline-flex', gap: 6 }}>
                <button
                  className="tv-btn active"
                  style={{ height: 24, fontSize: 11 }}
                  disabled={exSyncing}
                  onClick={() => void handleSyncExchange()}
                >
                  <RefreshCw size={11} />
                  <span>{exSyncing ? '同步中...' : '同步账户'}</span>
                </button>
                <button
                  className="tv-btn"
                  style={{ height: 24, fontSize: 11 }}
                  disabled={reviewLoading || !exSnapshot || exSnapshot.recentFills.length === 0}
                  onClick={() => void handleRunAIReview('exchange')}
                  title="用 AI 诊断交易所真实已平仓记录"
                >
                  <Sparkles size={11} />
                  <span>{reviewLoading ? '复盘中...' : 'AI 复盘实盘'}</span>
                </button>
              </div>
            </div>

            {exError && (
              <div style={{ padding: '4px 10px', fontSize: 11.5 }} className="text-down">
                ✕ {exError}
              </div>
            )}
            {exNotice && (
              <div style={{ padding: '4px 10px', fontSize: 11.5, color: '#26a69a' }}>
                {exNotice}
              </div>
            )}

            {(reviewError || reviewResult) && activeTab === 'exchange' && (
              <div
                style={{
                  margin: '4px 10px',
                  padding: '8px 10px',
                  borderRadius: 6,
                  border: '1px solid var(--border)',
                  background: 'var(--bg-panel)',
                  fontSize: 12,
                  lineHeight: 1.55,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <span style={{ fontWeight: 700, color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Sparkles size={12} />
                    <span>AI 实盘成交深度复盘</span>
                  </span>
                  <button
                    className="tv-btn tv-btn-icon"
                    style={{ width: 20, height: 20 }}
                    onClick={() => {
                      setReviewResult(null);
                      setReviewError(null);
                    }}
                  >
                    <X size={12} />
                  </button>
                </div>
                {reviewError ? (
                  <div className="text-down">{reviewError}</div>
                ) : (
                  <div style={{ whiteSpace: 'pre-wrap', maxHeight: 150, overflowY: 'auto' }}>
                    {reviewResult?.report}
                  </div>
                )}
              </div>
            )}

            <div className="tv-quant-scroll">
              {!exSnapshot ? (
                <div className="tv-quant-empty">
                  在左侧保存只读/交易 API Key 后，点击右上角「同步账户」即可查看真实/测试网持仓与已平仓盈亏，并支持 AI 实盘复盘
                </div>
              ) : exSnapshot.positions.length === 0 && exSnapshot.recentFills.length === 0 ? (
                <div className="tv-quant-empty">当前账户暂无永续持仓与近期平仓记录</div>
              ) : (
                <table className="tv-quant-table tabular-nums">
                  <thead>
                    <tr>
                      <th>合约</th>
                      <th>方向 / 杠杆</th>
                      <th>数量</th>
                      <th>开仓 / 标记价</th>
                      <th>强平价</th>
                      <th style={{ textAlign: 'right' }}>未实现盈亏</th>
                      <th style={{ textAlign: 'right' }}>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {exSnapshot.positions.map((p, i) => (
                      <tr key={`${p.symbol}_${i}`}>
                        <td>
                          <button
                            className="tv-slot-link-btn"
                            onClick={() => onSelectSymbol(p.symbol, 'crypto')}
                          >
                            {p.symbol}
                          </button>
                        </td>
                        <td>
                          {p.side === 'long' ? '多' : '空'} · {p.leverage}x
                        </td>
                        <td>{p.qty}</td>
                        <td>
                          {p.entryPrice} / {p.markPrice}
                        </td>
                        <td className="text-down" style={{ fontSize: 11 }}>
                          {p.liquidationPrice && p.liquidationPrice > 0 ? p.liquidationPrice : '-'}
                        </td>
                        <td
                          style={{ textAlign: 'right', fontWeight: 700 }}
                          className={p.unrealizedPnl >= 0 ? 'text-up' : 'text-down'}
                        >
                          {fmtUsd(p.unrealizedPnl)}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            className="tv-preset-chip"
                            disabled={exClosingSym === p.symbol}
                            onClick={() => void handleCloseExchangePos(p.symbol, p.side, p.qty)}
                          >
                            {exClosingSym === p.symbol ? '平仓中...' : '市价平仓'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
