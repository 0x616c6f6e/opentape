import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart2,
  Bell,
  BellOff,
  Camera,
  Copy,
  Crosshair,
  LineChart,
  Magnet,
  Maximize2,
  Minus,
  Plus,
  Radio,
  RefreshCw,
  Ruler,
  Settings,
  Sparkles,
  Trash2,
  TrendingUp,
  Zap,
} from 'lucide-react';
import {
  Candle,
  ChartType,
  ConnectionStatus,
  DEFAULT_CN_SYMBOLS,
  DEFAULT_CRYPTO_SYMBOLS,
  DEFAULT_US_SYMBOLS,
  DrawingItem,
  DrawingTool,
  formatPrice,
  getSymbolInfo,
  getTimeframeSeconds,
  IndicatorConfig,
  MarketType,
  PriceAlert,
  PriceScaleMode,
  SymbolInfo,
  TickerData,
  Timeframe,
} from './types/market';
import {
  AITier,
  AppSettings,
  DEFAULT_SETTINGS,
  extractNonSecretPreferences,
  isAIModuleConfigured,
  loadLocalThemeHint,
  normalizeLoadedSettings,
  saveLocalThemeHint,
} from './types/settings';
import {
  CRYPTO_EXCHANGE_DISPLAY,
  fetchCryptoKlines,
  fetchCryptoTickers,
  subscribeCryptoKline,
  subscribeCryptoWatchlistTickers,
} from './services/cryptoService';
import {
  fetchUSStockKlines,
  fetchUSStockTickers,
  subscribeFinnhubTrades,
  subscribeUSStockPolling,
} from './services/usStockService';
import {
  fetchCNStockKlines,
  fetchCNStockTickers,
  subscribeCNStockPolling,
} from './services/cnStockService';
import { TopToolbar } from './components/TopToolbar';
import { LeftToolbar } from './components/LeftToolbar';
import {
  ChartCanvas,
  ChartCanvasHandle,
  ChartContextMenuPayload,
  ChartPositionLine,
} from './components/ChartCanvas';
import { ContextMenu, ContextMenuEntry } from './components/ContextMenu';
import { QuantDrawerTab, QuantLabDrawer } from './components/QuantLabDrawer';
import { WatchlistPanel } from './components/WatchlistPanel';
import { BottomBar } from './components/BottomBar';
import { SymbolSearchModal, SymbolSearchMode } from './components/SymbolSearchModal';
import { SettingsModal, SettingsTab } from './components/SettingsModal';
import { NewsMonitorPanel } from './components/NewsMonitorPanel';
import { AIDeskModal } from './components/AIDeskModal';
import { LoginScreen } from './components/LoginScreen';
import {
  AuthStatus,
  deleteUserSecret,
  EMPTY_SECRET_STATUS,
  fetchAuthStatus,
  fetchUserVault,
  GoogleUser,
  logoutAccount,
  saveUserVault,
  SecretFieldName,
  UserVaultSecretStatus,
} from './services/authService';
import {
  AINewsInsight,
  analyzeNewsWithAI,
} from './services/aiAnalysisService';
import {
  sendWebhookSignal,
  WebhookSignalPayload,
} from './services/webhookService';
import {
  DEFAULT_PAPER_ACCOUNT,
  DEFAULT_STRATEGY_CONFIG,
  PaperAccountState,
  PaperPosition,
  PaperTradeRecord,
  runBacktest,
  STRATEGY_LIST,
  StrategyConfig,
} from './services/quantEngine';
import {
  clearServerSignalEvents,
  DaemonRuntimeStats,
  fetchQuantDaemonState,
  runServerTasksNow,
  saveServerStrategyTasks,
  ServerSignalEvent,
  ServerStrategyTask,
} from './services/quantDaemonService';
import {
  JevNewsScore,
  JevRegimeSignal,
  scanSymbolRegimeWithJev,
  screenNewsWithJev,
} from './services/jevService';
import {
  collectNewsFromServer,
  DEFAULT_NEWS_CONFIG,
  NewsArticle,
  NewsMonitorConfig,
  NewsTarget,
  playNewsAlertSound,
  sendDesktopNewsNotification,
} from './services/newsMonitorService';

interface TradingTerminalProps {
  user: GoogleUser;
  onLogout: () => void;
}

function TradingTerminal({ user, onLogout }: TradingTerminalProps) {
  const [activeItem, setActiveItem] = useState<{ symbol: string; market: MarketType }>({
    symbol: 'NVDA',
    market: 'us',
  });
  const { symbol, market } = activeItem;

  const [settings, setSettings] = useState<AppSettings>(() => ({
    ...DEFAULT_SETTINGS,
    ...loadLocalThemeHint(),
  }));
  const [secretStatus, setSecretStatus] = useState<UserVaultSecretStatus>(EMPTY_SECRET_STATUS);
  const [vaultReady, setVaultReady] = useState<boolean>(false);
  const [vaultVersion, setVaultVersion] = useState<number>(0);

  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('appearance');
  const [aiDeskOpen, setAiDeskOpen] = useState<boolean>(false);
  const [aiInsights, setAiInsights] = useState<Record<string, AINewsInsight>>({});
  const [analyzingIds, setAnalyzingIds] = useState<Record<string, boolean>>({});
  const [jevScores, setJevScores] = useState<Record<string, JevNewsScore>>({});
  const [jevScreeningNews, setJevScreeningNews] = useState<boolean>(false);
  const [jevRegimes, setJevRegimes] = useState<Record<string, JevRegimeSignal>>({});
  const [jevScanningWatchlist, setJevScanningWatchlist] = useState<boolean>(false);

  const [customSymbols, setCustomSymbols] = useState<SymbolInfo[]>([]);
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');
  const [chartType, setChartType] = useState<ChartType>('candlestick');
  const [showWatchlist, setShowWatchlist] = useState<boolean>(true);
  const [rightTab, setRightTab] = useState<'watchlist' | 'news'>('watchlist');
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchMode, setSearchMode] = useState<SymbolSearchMode>('switch');

  // Proactive target news monitoring state (synced per Google account)
  const [newsConfig, setNewsConfig] = useState<NewsMonitorConfig>(() => ({ ...DEFAULT_NEWS_CONFIG }));
  const [newsArticles, setNewsArticles] = useState<NewsArticle[]>([]);
  const [newsSources, setNewsSources] = useState<string[]>([]);
  const [newsLastFetchedAt, setNewsLastFetchedAt] = useState<number | null>(null);
  const [newsCollecting, setNewsCollecting] = useState<boolean>(false);
  const [newsError, setNewsError] = useState<string | null>(null);
  const [breakingToast, setBreakingToast] = useState<NewsArticle | null>(null);
  const seenNewsIdsRef = useRef<Set<string>>(new Set());
  const pushedWebhookIdsRef = useRef<Set<string>>(new Set());
  const newsHydratedRef = useRef<boolean>(false);
  const toastTimerRef = useRef<number | null>(null);

  const [indicators, setIndicators] = useState<IndicatorConfig>({
    ma7: true,
    ma25: true,
    ma99: false,
    ema20: false,
    boll: false,
    volume: true,
  });

  const [activeProviderLabel, setActiveProviderLabel] = useState<string>('连接中...');
  const [finnhubConnected, setFinnhubConnected] = useState<boolean>(false);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const [tickers, setTickers] = useState<Record<string, TickerData>>({});

  const [activeTool, setActiveTool] = useState<DrawingTool>('crosshair');
  const [magnetMode, setMagnetMode] = useState<boolean>(false);
  const [drawingsByKey, setDrawingsByKey] = useState<Record<string, DrawingItem[]>>({});
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    entries: ContextMenuEntry[];
  } | null>(null);
  const [quickToast, setQuickToast] = useState<{
    title: string;
    detail?: string;
    tone?: 'info' | 'alert';
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);
  const quickToastTimerRef = useRef<number | null>(null);

  const [priceScaleMode, setPriceScaleMode] = useState<PriceScaleMode>('normal');
  const [autoScale, setAutoScale] = useState<boolean>(true);

  // Quant Lab (Strategy Backtest + Paper Trading)
  const [quantOpen, setQuantOpen] = useState<boolean>(false);
  const [quantTab, setQuantTab] = useState<QuantDrawerTab>('backtest');
  const [strategyConfig, setStrategyConfig] = useState<StrategyConfig>(DEFAULT_STRATEGY_CONFIG);
  const [showMarkersOnChart, setShowMarkersOnChart] = useState<boolean>(true);
  const [autoPaperEnabled, setAutoPaperEnabled] = useState<boolean>(false);
  const lastAutoSignalKeyRef = useRef<string>('');
  const [daemonStats, setDaemonStats] = useState<DaemonRuntimeStats | null>(null);
  const [serverTasks, setServerTasks] = useState<ServerStrategyTask[]>([]);
  const [serverEvents, setServerEvents] = useState<ServerSignalEvent[]>([]);
  const [daemonBusy, setDaemonBusy] = useState<boolean>(false);

  const chartRef = useRef<ChartCanvasHandle>(null);
  const activeLastCandleRef = useRef<Candle | null>(null);
  const activeContextRef = useRef<{ symbol: string; market: MarketType; timeframe: Timeframe }>({
    symbol: 'NVDA',
    market: 'us',
    timeframe: '15m',
  });
  activeContextRef.current = { symbol, market, timeframe };

  // Load THIS Google account's encrypted vault (preferences + newsConfig + masked secret status)
  useEffect(() => {
    let active = true;
    fetchUserVault()
      .then((vault) => {
        if (!active) return;
        setSettings(normalizeLoadedSettings(vault.preferences));
        setSecretStatus(vault.secretStatus);
        if (vault.newsConfig) {
          setNewsConfig({ ...DEFAULT_NEWS_CONFIG, ...vault.newsConfig });
        }
        setVaultReady(true);
      })
      .catch(() => {
        if (active) setVaultReady(true);
      });
    return () => {
      active = false;
    };
  }, [user.email]);

  // Apply theme & red/green color scheme attributes on <html>
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
    document.documentElement.setAttribute('data-color-scheme', settings.colorScheme);
    saveLocalThemeHint(settings.theme, settings.colorScheme);
  }, [settings.theme, settings.colorScheme]);

  // Global shortcuts: Ctrl+K (search), Ctrl+, (settings), Alt+R (reset view)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchMode('switch');
        setSearchOpen((prev) => !prev);
      } else if ((e.metaKey || e.ctrlKey) && e.key === ',') {
        e.preventDefault();
        setSettingsOpen((prev) => !prev);
      } else if (e.altKey && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        setAutoScale(true);
        chartRef.current?.fitContent();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleUpdateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveUserVault({ preferences: extractNonSecretPreferences(next) })
        .then((v) => setSecretStatus(v.secretStatus))
        .catch(() => {});
      return next;
    });
  }, []);

  const handleSaveSecret = useCallback(async (field: SecretFieldName, value: string) => {
    const updated = await saveUserVault({ secrets: { [field]: value } });
    setSecretStatus(updated.secretStatus);
    setVaultVersion((v) => v + 1);
  }, []);

  const handleDeleteSecret = useCallback(async (field: SecretFieldName) => {
    const updated = await deleteUserSecret(field);
    setSecretStatus(updated.secretStatus);
    setVaultVersion((v) => v + 1);
  }, []);

  const handleResetSettings = useCallback(() => {
    setSettings({ ...DEFAULT_SETTINGS });
    saveUserVault({ preferences: extractNonSecretPreferences(DEFAULT_SETTINGS) }).catch(() => {});
  }, []);

  const handleUpdateNewsConfig = useCallback((patch: Partial<NewsMonitorConfig>) => {
    setNewsConfig((prev) => {
      const next = { ...prev, ...patch };
      saveUserVault({ newsConfig: next }).catch(() => {});
      return next;
    });
  }, []);

  const effectiveNewsTargets = useMemo<NewsTarget[]>(() => {
    const map = new Map<string, NewsTarget>();
    if (newsConfig.followActiveSymbol) {
      map.set(`${market}:${symbol}`, { symbol, market });
    }
    for (const t of newsConfig.targets) {
      map.set(`${t.market}:${t.symbol}`, t);
    }
    return Array.from(map.values());
  }, [newsConfig.followActiveSymbol, newsConfig.targets, market, symbol]);

  const handleOpenSettings = useCallback((tab: SettingsTab = 'appearance') => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, []);

  const aiL1Configured = isAIModuleConfigured(settings, secretStatus, 'L1');
  const aiL2Configured = isAIModuleConfigured(settings, secretStatus, 'L2');
  const aiConfigured = aiL1Configured || aiL2Configured || isAIModuleConfigured(settings, secretStatus, 'L3') || isAIModuleConfigured(settings, secretStatus, 'L4');

  const jevConfigured = Boolean(
    secretStatus.jevApiKey.configured && settings.jevEndpoint.trim()
  );

  const handleJevScreenBatch = useCallback(
    async (items: NewsArticle[]) => {
      if (!jevConfigured) {
        handleOpenSettings('ai');
        return;
      }
      const pending = items.filter((a) => !jevScores[a.id]);
      if (pending.length === 0) return;
      setJevScreeningNews(true);
      setNewsError(null);
      try {
        // Jev System-1 is designed for parallel ultra-low-latency scoring
        const results = await Promise.allSettled(
          pending.map(async (article) => ({
            id: article.id,
            score: await screenNewsWithJev(article, settings),
          }))
        );
        const updates: Record<string, JevNewsScore> = {};
        let firstErr: string | null = null;
        for (const r of results) {
          if (r.status === 'fulfilled') {
            updates[r.value.id] = r.value.score;
          } else if (!firstErr) {
            firstErr = r.reason instanceof Error ? r.reason.message : 'Jev 初筛失败';
          }
        }
        if (Object.keys(updates).length > 0) {
          setJevScores((prev) => ({ ...prev, ...updates }));
        } else if (firstErr) {
          setNewsError(firstErr);
        }
      } finally {
        setJevScreeningNews(false);
      }
    },
    [jevConfigured, jevScores, handleOpenSettings, settings]
  );

  const handleJevScanWatchlist = useCallback(
    async (items: SymbolInfo[]) => {
      if (!jevConfigured) {
        handleOpenSettings('ai');
        return;
      }
      const ready = items.filter((s) => Boolean(tickers[s.symbol]));
      if (ready.length === 0) return;
      setJevScanningWatchlist(true);
      try {
        const results = await Promise.allSettled(
          ready.map(async (info) => ({
            symbol: info.symbol,
            regime: await scanSymbolRegimeWithJev(info, tickers[info.symbol], settings),
          }))
        );
        const updates: Record<string, JevRegimeSignal> = {};
        for (const r of results) {
          if (r.status === 'fulfilled') {
            updates[r.value.symbol] = r.value.regime;
          }
        }
        if (Object.keys(updates).length > 0) {
          setJevRegimes((prev) => ({ ...prev, ...updates }));
        }
      } finally {
        setJevScanningWatchlist(false);
      }
    },
    [jevConfigured, tickers, handleOpenSettings, settings]
  );

  const showQuickToast = useCallback(
    (
      title: string,
      detail?: string,
      tone: 'info' | 'alert' = 'info',
      durationMs = 3200,
      action?: { label: string; onClick: () => void }
    ) => {
      setQuickToast({
        title,
        detail,
        tone,
        actionLabel: action?.label,
        onAction: action?.onClick,
      });
      if (quickToastTimerRef.current !== null) {
        window.clearTimeout(quickToastTimerRef.current);
      }
      quickToastTimerRef.current = window.setTimeout(() => setQuickToast(null), durationMs);
    },
    []
  );

  const webhookConfigured = Boolean(secretStatus.webhookUrl?.configured);

  const maybeAutoPushWebhook = useCallback(
    async (dedupeKey: string, signal: WebhookSignalPayload) => {
      if (!settings.webhookEnabled || !webhookConfigured) return;
      if (pushedWebhookIdsRef.current.has(dedupeKey)) return;

      if (signal.type === 'ai_news' && !settings.webhookPushOnAINews) return;
      if (signal.type === 'jev_news' && !settings.webhookPushOnJevSignal) return;
      if (signal.type === 'price_alert' && !settings.webhookPushOnPriceAlert) return;

      if (signal.type === 'ai_news' || signal.type === 'jev_news') {
        const minScore = settings.webhookMinImpact || 7;
        if ((signal.impactScore ?? 0) < minScore) return;
        if (settings.webhookSentimentFilter === 'directional' && signal.sentiment === 'neutral') {
          return;
        }
      }

      pushedWebhookIdsRef.current.add(dedupeKey);
      try {
        const res = await sendWebhookSignal(signal, {
          format: settings.webhookFormat,
          channel: settings.webhookChannel,
          dedupeKey,
        });
        if ((res as { deduplicated?: boolean }).deduplicated) return;
        showQuickToast(
          `📡 已自动推送信号到 Webhook · ${signal.symbol}`,
          `${res.format} (${res.ms}ms)`,
          'info',
          3600
        );
      } catch (err) {
        pushedWebhookIdsRef.current.delete(dedupeKey);
        showQuickToast(
          'Webhook 信号推送失败',
          err instanceof Error ? err.message : '请检查 Webhook 地址',
          'alert',
          4500
        );
      }
    },
    [
      settings.webhookChannel,
      settings.webhookEnabled,
      settings.webhookFormat,
      settings.webhookMinImpact,
      settings.webhookPushOnAINews,
      settings.webhookPushOnJevSignal,
      settings.webhookPushOnPriceAlert,
      settings.webhookSentimentFilter,
      showQuickToast,
      webhookConfigured,
    ]
  );

  const handleManualPushNewsWebhook = useCallback(
    async (article: NewsArticle, insight: AINewsInsight) => {
      if (!webhookConfigured) {
        handleOpenSettings('webhook');
        return;
      }
      try {
        const res = await sendWebhookSignal(
          {
            type: 'ai_news',
            symbol: article.symbol,
            market: article.market,
            sentiment: insight.sentiment,
            impactScore: insight.impactScore,
            novelty: insight.novelty,
            title: article.title,
            summary: insight.zhSummary,
            reason: insight.reason,
            source: article.source,
            tier: insight.tier,
            model: insight.provider ? `${insight.provider}·${insight.model}` : insight.model,
            url: article.url,
          },
          { format: settings.webhookFormat, channel: settings.webhookChannel }
        );
        showQuickToast(
          `📡 已推送 ${article.symbol} 信号到 Webhook`,
          `${res.format} (${res.ms}ms)`,
          'info',
          3000
        );
      } catch (err) {
        showQuickToast(
          'Webhook 推送失败',
          err instanceof Error ? err.message : '请检查 Webhook 配置',
          'alert',
          4500
        );
      }
    },
    [handleOpenSettings, settings.webhookChannel, settings.webhookFormat, showQuickToast, webhookConfigured]
  );

  const handleAnalyzeNews = useCallback(
    async (
      article: NewsArticle,
      tier: AITier = 'L2',
      options?: { allowWebhookPush?: boolean }
    ) => {
      if (!isAIModuleConfigured(settings, secretStatus, tier)) {
        handleOpenSettings('ai');
        return;
      }
      setAnalyzingIds((prev) => ({ ...prev, [article.id]: true }));
      try {
        const insight = await analyzeNewsWithAI(article, settings, tier);
        setAiInsights((prev) => ({ ...prev, [article.id]: insight }));
        if (options?.allowWebhookPush) {
          void maybeAutoPushWebhook(`ai:${article.id}`, {
            type: 'ai_news',
            symbol: article.symbol,
            market: article.market,
            sentiment: insight.sentiment,
            impactScore: insight.impactScore,
            novelty: insight.novelty,
            title: article.title,
            summary: insight.zhSummary,
            reason: insight.reason,
            source: article.source,
            tier: insight.tier,
            model: insight.provider ? `${insight.provider}·${insight.model}` : insight.model,
            url: article.url,
          });
        }
      } catch (err) {
        setNewsError(err instanceof Error ? err.message : 'AI 新闻解读失败');
      } finally {
        setAnalyzingIds((prev) => {
          const next = { ...prev };
          delete next[article.id];
          return next;
        });
      }
    },
    [secretStatus, handleOpenSettings, maybeAutoPushWebhook, settings]
  );

  const handleBatchAnalyzeTop = useCallback(
    async (items: NewsArticle[]) => {
      if (!aiL1Configured) {
        handleOpenSettings('ai');
        return;
      }
      // Batch news screening uses ultra-fast L1 tier + independent translator
      const pending = items.filter((a) => !aiInsights[a.id] && !analyzingIds[a.id]);
      for (const item of pending) {
        await handleAnalyzeNews(item, 'L1');
      }
    },
    [aiL1Configured, aiInsights, analyzingIds, handleAnalyzeNews, handleOpenSettings]
  );

  const runNewsCollection = useCallback(async () => {
    if (effectiveNewsTargets.length === 0) return;
    setNewsCollecting(true);
    setNewsError(null);
    try {
      const res = await collectNewsFromServer(
        effectiveNewsTargets,
        settings.finnhubKey,
        newsConfig.includeCnMacro,
        newsConfig.keywords
      );

      const newlyArrived: NewsArticle[] = [];
      const marked: NewsArticle[] = res.items.map((item) => {
        const alreadySeen = seenNewsIdsRef.current.has(item.id);
        if (!alreadySeen) {
          seenNewsIdsRef.current.add(item.id);
          if (newsHydratedRef.current) {
            newlyArrived.push({ ...item, isNew: true });
            return { ...item, isNew: true };
          }
        }
        return item;
      });

      const wasHydrated = newsHydratedRef.current;
      newsHydratedRef.current = true;

      setNewsArticles((prev) => {
        const prevNewIds = new Set(prev.filter((a) => a.isNew).map((a) => a.id));
        return marked.map((item) =>
          item.isNew || prevNewIds.has(item.id) ? { ...item, isNew: true } : item
        );
      });
      setNewsSources(res.sources);
      setNewsLastFetchedAt(res.fetchedAt);

      if (wasHydrated && newlyArrived.length > 0) {
        const top = newlyArrived[0];
        let shouldAlert = true;

        if (settings.jevAutoScreenNews && jevConfigured) {
          try {
            const jevScore = await screenNewsWithJev(top, settings);
            setJevScores((prev) => ({ ...prev, [top.id]: jevScore }));
            if (settings.jevHighImpactOnlyAlert && jevScore.impactScore10 < 7) {
              shouldAlert = false;
            }
            void maybeAutoPushWebhook(`jev:${top.id}`, {
              type: 'jev_news',
              symbol: top.symbol,
              market: top.market,
              sentiment: jevScore.sentiment,
              impactScore: jevScore.impactScore10,
              novelty: `突发概率 ${(jevScore.breakingProb * 100).toFixed(0)}%`,
              title: top.title,
              summary: top.summary || top.title,
              reason: `Jev 方向置信 ${(jevScore.sentimentConfidence * 100).toFixed(0)}%`,
              source: top.source,
              tier: 'Jev',
              model: settings.jevModel || 'jev-latest',
              url: top.url,
            });
          } catch {
            // Fall through to standard alert if Jev temporarily unavailable
          }
        }

        if (shouldAlert) {
          if (newsConfig.soundAlert) {
            playNewsAlertSound();
          }
          if (newsConfig.desktopNotify) {
            sendDesktopNewsNotification(top);
          }
          setBreakingToast(top);
          if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
          toastTimerRef.current = window.setTimeout(() => setBreakingToast(null), 8500);
        }

        if (settings.aiAutoAnalyzeNews && aiL1Configured) {
          for (const item of newlyArrived.slice(0, 3)) {
            void handleAnalyzeNews(item, 'L1', { allowWebhookPush: true });
          }
        }
      }
    } catch (err) {
      setNewsError(err instanceof Error ? err.message : '新闻收集失败');
    } finally {
      setNewsCollecting(false);
    }
  }, [
    effectiveNewsTargets,
    settings,
    jevConfigured,
    aiL1Configured,
    handleAnalyzeNews,
    maybeAutoPushWebhook,
    newsConfig.includeCnMacro,
    newsConfig.keywords,
    newsConfig.soundAlert,
    newsConfig.desktopNotify,
  ]);

  // Proactive background news collection loop
  useEffect(() => {
    if (!vaultReady) return;
    runNewsCollection();

    if (!newsConfig.enabled || newsConfig.intervalSeconds <= 0) return;
    const timer = window.setInterval(runNewsCollection, newsConfig.intervalSeconds * 1000);
    return () => window.clearInterval(timer);
  }, [vaultReady, vaultVersion, newsConfig.enabled, newsConfig.intervalSeconds, runNewsCollection]);

  const unreadNewsCount = useMemo(
    () => newsArticles.filter((a) => a.isNew).length,
    [newsArticles]
  );

  const handleMarkAllNewsRead = useCallback(() => {
    setNewsArticles((prev) => prev.map((a) => (a.isNew ? { ...a, isNew: false } : a)));
  }, []);

  const handleOpenNewsMonitor = useCallback(() => {
    setShowWatchlist(true);
    setRightTab('news');
  }, []);

  // Load real K-lines + real-time updates for whichever symbol (US or Crypto) is active
  useEffect(() => {
    if (!vaultReady) return;
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;

    const load = async () => {
      setLoading(true);
      setErrorMessage(null);
      setConnectionStatus('connecting');

      if (market === 'us') {
        try {
          const result = await fetchUSStockKlines(symbol, timeframe, settings.usProvider);
          if (cancelled) return;

          setCandles(result.candles);
          setLoading(false);
          setConnectionStatus('live');
          const baseLabel =
            result.provider === 'yahoo'
              ? 'Yahoo 美股'
              : result.provider === 'tencent'
              ? '腾讯美股'
              : '新浪/腾讯美股';
          setActiveProviderLabel(baseLabel);

          if (result.ticker) {
            setTickers((prev) => ({
              ...prev,
              [symbol]: {
                ...(prev[symbol] ?? result.ticker!),
                ...result.ticker!,
              },
            }));
          }

          const last = result.candles[result.candles.length - 1];
          activeLastCandleRef.current = last ? { ...last } : null;
          if (last) {
            unsubscribe = subscribeUSStockPolling(
              symbol,
              timeframe,
              last,
              settings.usProvider,
              settings.usRefreshSeconds,
              {
                onCandle: (tickCandle) => {
                  if (cancelled) return;
                  activeLastCandleRef.current = tickCandle;
                  chartRef.current?.updateRealtimeCandle(tickCandle);
                  setConnectionStatus('live');
                  setTickers((prev) => {
                    const existing = prev[symbol];
                    if (!existing) return prev;
                    return {
                      ...prev,
                      [symbol]: {
                        ...existing,
                        price: tickCandle.close,
                        high24h: Math.max(existing.high24h, tickCandle.high),
                        low24h: Math.min(existing.low24h, tickCandle.low),
                      },
                    };
                  });
                },
                onTicker: (freshTicker) => {
                  if (cancelled) return;
                  setTickers((prev) => ({ ...prev, [symbol]: freshTicker }));
                },
              }
            );
          }
        } catch (err) {
          if (cancelled) return;
          setCandles([]);
          setLoading(false);
          setConnectionStatus('error');
          setErrorMessage(err instanceof Error ? err.message : '无法连接到美股行情接口');
        }
        return;
      }

      if (market === 'cn') {
        try {
          const result = await fetchCNStockKlines(symbol, timeframe);
          if (cancelled) return;

          setCandles(result.candles);
          setLoading(false);
          setConnectionStatus('live');
          setActiveProviderLabel(result.provider === 'sina' ? '新浪 A 股' : '腾讯 A 股');

          if (result.ticker) {
            setTickers((prev) => ({
              ...prev,
              [symbol]: {
                ...(prev[symbol] ?? result.ticker!),
                ...result.ticker!,
              },
            }));
          }

          const last = result.candles[result.candles.length - 1];
          activeLastCandleRef.current = last ? { ...last } : null;
          if (last) {
            unsubscribe = subscribeCNStockPolling(
              symbol,
              timeframe,
              last,
              settings.usRefreshSeconds,
              {
                onCandle: (tickCandle) => {
                  if (cancelled) return;
                  activeLastCandleRef.current = tickCandle;
                  chartRef.current?.updateRealtimeCandle(tickCandle);
                  setConnectionStatus('live');
                  setTickers((prev) => {
                    const existing = prev[symbol];
                    if (!existing) return prev;
                    return {
                      ...prev,
                      [symbol]: {
                        ...existing,
                        price: tickCandle.close,
                        high24h: Math.max(existing.high24h, tickCandle.high),
                        low24h: Math.min(existing.low24h, tickCandle.low),
                      },
                    };
                  });
                },
                onTicker: (freshTicker) => {
                  if (cancelled) return;
                  setTickers((prev) => ({ ...prev, [symbol]: freshTicker }));
                },
              }
            );
          }
        } catch (err) {
          if (cancelled) return;
          setCandles([]);
          setLoading(false);
          setConnectionStatus('error');
          setErrorMessage(err instanceof Error ? err.message : '无法连接到 A 股行情接口');
        }
        return;
      }

      // Crypto via multi-exchange REST (OKX / Gate.io / Binance / Bybit + failover) & WebSocket
      try {
        const result = await fetchCryptoKlines(symbol, timeframe, 300, settings.cryptoProvider);
        if (cancelled) return;
        const liveData = result.candles;
        const exLabel = CRYPTO_EXCHANGE_DISPLAY[result.provider];
        setCandles(liveData);
        setLoading(false);
        setActiveProviderLabel(`${exLabel} 实时 WS`);

        const last = liveData[liveData.length - 1];
        if (last) {
          setTickers((prev) => {
            const existing = prev[symbol];
            return {
              ...prev,
              [symbol]: existing
                ? { ...existing, price: last.close }
                : {
                    symbol,
                    price: last.close,
                    change24h: last.close - liveData[0].open,
                    changePercent24h: ((last.close - liveData[0].open) / liveData[0].open) * 100,
                    high24h: Math.max(...liveData.slice(-24).map((c) => c.high)),
                    low24h: Math.min(...liveData.slice(-24).map((c) => c.low)),
                    volume24h: liveData.slice(-24).reduce((s, c) => s + c.volume, 0),
                    quoteVolume24h:
                      liveData.slice(-24).reduce((s, c) => s + c.volume, 0) * last.close,
                  },
            };
          });
        }

        unsubscribe = subscribeCryptoKline(
          symbol,
          timeframe,
          result.provider,
          {
            onOpen: (mode) => {
              if (cancelled) return;
              setConnectionStatus('live');
              setActiveProviderLabel(
                mode === 'ws'
                  ? `${exLabel}${result.resolvedPair ? ` (${result.resolvedPair})` : ''} 实时 WS`
                  : `${exLabel} 实时轮询`
              );
            },
            onCandle: (tickCandle) => {
              if (cancelled) return;
              chartRef.current?.updateRealtimeCandle(tickCandle);
              setConnectionStatus('live');
              setTickers((prev) => {
                const existing = prev[symbol];
                if (!existing) return prev;
                return {
                  ...prev,
                  [symbol]: {
                    ...existing,
                    price: tickCandle.close,
                  },
                };
              });
            },
            onError: () => {
              if (!cancelled) setConnectionStatus('reconnecting');
            },
          },
          result.resolvedPair
        );
      } catch (err) {
        if (cancelled) return;
        setCandles([]);
        setLoading(false);
        setConnectionStatus('error');
        setErrorMessage(
          `无法连接加密货币行情接口（${
            err instanceof Error ? err.message : '网络错误'
          }），可在右上角「设置 → 行情与代理」切换 OKX / Gate.io / Bybit / 币安 或配置 HTTP 代理。`
        );
      }
    };

    load();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [
    vaultReady,
    vaultVersion,
    market,
    symbol,
    timeframe,
    settings.usProvider,
    settings.cryptoProvider,
    settings.usRefreshSeconds,
    settings.proxyEnabled,
    reloadNonce,
  ]);

  const removedWatchlistKeys = useMemo(
    () => (Array.isArray(settings.watchlistRemovedKeys) ? settings.watchlistRemovedKeys : []),
    [settings.watchlistRemovedKeys]
  );

  const mergedCustomSymbols = useMemo(() => {
    const map = new Map<string, SymbolInfo>();
    for (const item of settings.watchlistCustomItems ?? []) {
      const sym = String(item.symbol || '').toUpperCase();
      if (!sym) continue;
      map.set(`${item.market}:${sym}`, getSymbolInfo(sym, item.market));
    }
    for (const s of customSymbols) {
      map.set(`${s.market}:${s.symbol}`, s);
    }
    return Array.from(map.values());
  }, [settings.watchlistCustomItems, customSymbols]);

  const allUsSymbols = useMemo(() => {
    const removedSet = new Set(removedWatchlistKeys);
    const defaults = DEFAULT_US_SYMBOLS.filter((s) => !removedSet.has(`us:${s.symbol}`));
    const extras = mergedCustomSymbols.filter(
      (s) =>
        s.market === 'us' &&
        !removedSet.has(`us:${s.symbol}`) &&
        !DEFAULT_US_SYMBOLS.some((b) => b.symbol === s.symbol)
    );
    return [...defaults, ...extras];
  }, [mergedCustomSymbols, removedWatchlistKeys]);

  const allCnSymbols = useMemo(() => {
    const removedSet = new Set(removedWatchlistKeys);
    const defaults = DEFAULT_CN_SYMBOLS.filter((s) => !removedSet.has(`cn:${s.symbol}`));
    const extras = mergedCustomSymbols.filter(
      (s) =>
        s.market === 'cn' &&
        !removedSet.has(`cn:${s.symbol}`) &&
        !DEFAULT_CN_SYMBOLS.some((b) => b.symbol === s.symbol)
    );
    return [...defaults, ...extras];
  }, [mergedCustomSymbols, removedWatchlistKeys]);

  const allCryptoSymbols = useMemo(() => {
    const removedSet = new Set(removedWatchlistKeys);
    const defaults = DEFAULT_CRYPTO_SYMBOLS.filter((s) => !removedSet.has(`crypto:${s.symbol}`));
    const extras = mergedCustomSymbols.filter(
      (s) =>
        s.market === 'crypto' &&
        !removedSet.has(`crypto:${s.symbol}`) &&
        !DEFAULT_CRYPTO_SYMBOLS.some((b) => b.symbol === s.symbol)
    );
    return [...defaults, ...extras];
  }, [mergedCustomSymbols, removedWatchlistKeys]);

  // Unified Watchlist live quotes: US Stocks
  useEffect(() => {
    if (!vaultReady || allUsSymbols.length === 0) return;
    let cancelled = false;

    const pullUSWatchlist = async () => {
      try {
        const { tickers: fresh } = await fetchUSStockTickers(allUsSymbols);
        if (!cancelled) {
          setTickers((prev) => ({ ...prev, ...fresh }));
        }
      } catch {
        // Keep existing real quotes on transient failure
      }
    };

    pullUSWatchlist();
    const intervalMs = Math.max(10, settings.usRefreshSeconds || 15) * 1000;
    const timer =
      settings.usRefreshSeconds > 0 ? window.setInterval(pullUSWatchlist, intervalMs) : null;

    return () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
    };
  }, [vaultReady, vaultVersion, allUsSymbols, settings.usRefreshSeconds, settings.proxyEnabled, reloadNonce]);

  // Single shared Finnhub WebSocket for all US stocks (chart + watchlist)
  useEffect(() => {
    const token = settings.finnhubKey.trim();
    if (!token) {
      setFinnhubConnected(false);
      return;
    }

    const symList = allUsSymbols.map((s) => s.symbol);
    return subscribeFinnhubTrades(symList, token, {
      onStatus: setFinnhubConnected,
      onTrades: (trades) => {
        const latestBySym = new Map<string, { price: number; volume: number }>();
        for (const t of trades) {
          const prev = latestBySym.get(t.symbol);
          latestBySym.set(t.symbol, {
            price: t.price,
            volume: (prev?.volume ?? 0) + t.volume,
          });
        }

        // Update watchlist tickers in real time
        setTickers((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const [sym, info] of latestBySym) {
            const existing = prev[sym];
            if (!existing) continue;
            const prevClose = existing.price - existing.change24h;
            const change24h = info.price - prevClose;
            const changePercent24h = prevClose > 0 ? (change24h / prevClose) * 100 : existing.changePercent24h;
            next[sym] = {
              ...existing,
              price: info.price,
              change24h,
              changePercent24h,
              high24h: Math.max(existing.high24h, info.price),
              low24h: Math.min(existing.low24h, info.price),
              volume24h: existing.volume24h + info.volume,
            };
            changed = true;
          }
          return changed ? next : prev;
        });

        // Update active US chart candle bar in real time
        const ctx = activeContextRef.current;
        if (ctx.market === 'us') {
          const matching = trades.filter((t) => t.symbol === ctx.symbol);
          const last = activeLastCandleRef.current;
          if (matching.length > 0 && last) {
            const intervalSec = getTimeframeSeconds(ctx.timeframe);
            let cur = { ...last };
            for (const t of matching) {
              const tsSec = Math.floor(t.timestampMs / 1000);
              const bucket =
                ctx.timeframe === '1d'
                  ? Math.floor(
                      Date.UTC(
                        new Date(t.timestampMs).getUTCFullYear(),
                        new Date(t.timestampMs).getUTCMonth(),
                        new Date(t.timestampMs).getUTCDate()
                      ) / 1000
                    )
                  : Math.floor(tsSec / intervalSec) * intervalSec;

              if (bucket > cur.time) {
                cur = {
                  time: bucket,
                  open: t.price,
                  high: t.price,
                  low: t.price,
                  close: t.price,
                  volume: t.volume,
                };
              } else if (bucket === cur.time) {
                cur = {
                  ...cur,
                  high: Math.max(cur.high, t.price),
                  low: Math.min(cur.low, t.price),
                  close: t.price,
                  volume: cur.volume + t.volume,
                };
              }
            }
            activeLastCandleRef.current = cur;
            chartRef.current?.updateRealtimeCandle(cur);
          }
        }
      },
    });
  }, [allUsSymbols, settings.finnhubKey]);

  // Unified Watchlist live quotes: China A-Shares
  useEffect(() => {
    if (!vaultReady || allCnSymbols.length === 0) return;
    let cancelled = false;

    const pullCNWatchlist = async () => {
      try {
        const { tickers: fresh } = await fetchCNStockTickers(allCnSymbols);
        if (!cancelled) {
          setTickers((prev) => ({ ...prev, ...fresh }));
        }
      } catch {
        // Keep existing quotes on transient failure
      }
    };

    pullCNWatchlist();
    const intervalMs = Math.max(10, settings.usRefreshSeconds || 15) * 1000;
    const timer =
      settings.usRefreshSeconds > 0 ? window.setInterval(pullCNWatchlist, intervalMs) : null;

    return () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
    };
  }, [vaultReady, vaultVersion, allCnSymbols, settings.usRefreshSeconds, reloadNonce]);

  // Unified Watchlist live quotes: Crypto (OKX / Gate.io / Binance / Bybit)
  useEffect(() => {
    if (!vaultReady || allCryptoSymbols.length === 0) return;
    let cancelled = false;
    let cleanupWs: (() => void) | null = null;
    const symList = allCryptoSymbols.map((s) => s.symbol);

    fetchCryptoTickers(symList, settings.cryptoProvider)
      .then(({ tickers: liveTickers, provider: resolvedEx }) => {
        if (cancelled) return;
        setTickers((prev) => ({ ...prev, ...liveTickers }));
        cleanupWs = subscribeCryptoWatchlistTickers(symList, resolvedEx, (sym, partial) => {
          if (cancelled) return;
          setTickers((prev) => ({
            ...prev,
            [sym]: {
              ...(prev[sym] ?? {
                symbol: sym,
                price: 0,
                change24h: 0,
                changePercent24h: 0,
                high24h: 0,
                low24h: 0,
                volume24h: 0,
                quoteVolume24h: 0,
              }),
              ...partial,
            },
          }));
        });
      })
      .catch(() => {
        // Pure live data, no mock fallback
      });

    return () => {
      cancelled = true;
      cleanupWs?.();
    };
  }, [
    vaultReady,
    vaultVersion,
    allCryptoSymbols,
    settings.cryptoProvider,
    settings.proxyEnabled,
    reloadNonce,
  ]);

  const watchlistKeySet = useMemo(() => {
    const set = new Set<string>();
    for (const s of allUsSymbols) set.add(`us:${s.symbol}`);
    for (const s of allCnSymbols) set.add(`cn:${s.symbol}`);
    for (const s of allCryptoSymbols) set.add(`crypto:${s.symbol}`);
    return set;
  }, [allUsSymbols, allCnSymbols, allCryptoSymbols]);

  const handleSelectSymbol = useCallback((nextSym: string, targetMarket: MarketType) => {
    const normalized = nextSym.toUpperCase();
    setActiveItem({ symbol: normalized, market: targetMarket });
  }, []);

  const handleAddToWatchlist = useCallback(
    (nextSym: string, targetMarket: MarketType) => {
      const normalized = nextSym.toUpperCase();
      const key = `${targetMarket}:${normalized}`;
      const info = getSymbolInfo(normalized, targetMarket);
      const defaults =
        targetMarket === 'us'
          ? DEFAULT_US_SYMBOLS
          : targetMarket === 'cn'
          ? DEFAULT_CN_SYMBOLS
          : DEFAULT_CRYPTO_SYMBOLS;
      const isDefault = defaults.some((s) => s.symbol === normalized);

      const nextRemoved = removedWatchlistKeys.filter((k) => k !== key);
      const existingSaved = settings.watchlistCustomItems ?? [];
      let nextCustom = existingSaved;

      if (!isDefault) {
        setCustomSymbols((prev) =>
          prev.some((s) => s.symbol === normalized && s.market === targetMarket)
            ? prev
            : [...prev, info]
        );
        if (!existingSaved.some((x) => x.symbol === normalized && x.market === targetMarket)) {
          nextCustom = [...existingSaved, { symbol: normalized, market: targetMarket }];
        }
      }

      handleUpdateSettings({
        watchlistCustomItems: nextCustom,
        watchlistRemovedKeys: nextRemoved,
      });
      showQuickToast(`已添加 ${info.displayCode} 到自选行情`);
    },
    [handleUpdateSettings, removedWatchlistKeys, settings.watchlistCustomItems, showQuickToast]
  );

  const handleRemoveFromWatchlist = useCallback(
    (item: SymbolInfo) => {
      const key = `${item.market}:${item.symbol}`;
      const defaults =
        item.market === 'us'
          ? DEFAULT_US_SYMBOLS
          : item.market === 'cn'
          ? DEFAULT_CN_SYMBOLS
          : DEFAULT_CRYPTO_SYMBOLS;
      const isDefault = defaults.some((s) => s.symbol === item.symbol);

      setCustomSymbols((prev) =>
        prev.filter((s) => !(s.symbol === item.symbol && s.market === item.market))
      );
      const nextCustom = (settings.watchlistCustomItems ?? []).filter(
        (s) => !(s.symbol === item.symbol && s.market === item.market)
      );
      const nextRemoved =
        isDefault && !removedWatchlistKeys.includes(key)
          ? [...removedWatchlistKeys, key]
          : removedWatchlistKeys;
      handleUpdateSettings({
        watchlistCustomItems: nextCustom,
        watchlistRemovedKeys: nextRemoved,
      });
      showQuickToast(`已从自选移除 ${item.displayCode}`, undefined, 'info', 4500, {
        label: '撤销',
        onClick: () => {
          handleAddToWatchlist(item.symbol, item.market);
        },
      });
    },
    [
      handleAddToWatchlist,
      handleUpdateSettings,
      removedWatchlistKeys,
      settings.watchlistCustomItems,
      showQuickToast,
    ]
  );

  const handleToggleWatchlist = useCallback(
    (nextSym: string, targetMarket: MarketType) => {
      const normalized = nextSym.toUpperCase();
      const key = `${targetMarket}:${normalized}`;
      if (watchlistKeySet.has(key)) {
        handleRemoveFromWatchlist(getSymbolInfo(normalized, targetMarket));
      } else {
        handleAddToWatchlist(normalized, targetMarket);
      }
    },
    [handleAddToWatchlist, handleRemoveFromWatchlist, watchlistKeySet]
  );

  const handleRestoreDefaultWatchlist = useCallback(() => {
    handleUpdateSettings({ watchlistRemovedKeys: [] });
    showQuickToast('已恢复默认自选行情列表');
  }, [handleUpdateSettings, showQuickToast]);

  const handleToggleIndicator = useCallback((key: keyof IndicatorConfig) => {
    setIndicators((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const drawingKey = `${market}:${symbol}`;
  const currentDrawings = drawingsByKey[drawingKey] ?? [];
  const allPriceAlerts = useMemo(
    () => (Array.isArray(settings.priceAlerts) ? settings.priceAlerts : []),
    [settings.priceAlerts]
  );
  const currentAlerts = useMemo(
    () => allPriceAlerts.filter((a) => !a.triggered && a.symbol === symbol && a.market === market),
    [allPriceAlerts, market, symbol]
  );

  const copyToClipboard = useCallback(
    (text: string, label: string) => {
      const done = () => showQuickToast(label, text, 'info', 2400);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(() => {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
          done();
        });
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        done();
      }
    },
    [showQuickToast]
  );

  const handleAddDrawing = useCallback(
    (item: DrawingItem) => {
      setDrawingsByKey((prev) => ({
        ...prev,
        [drawingKey]: [...(prev[drawingKey] ?? []), item],
      }));
    },
    [drawingKey]
  );

  const handleClearDrawings = useCallback(() => {
    setDrawingsByKey((prev) => ({ ...prev, [drawingKey]: [] }));
  }, [drawingKey]);

  const handleAddPriceAlert = useCallback(
    (targetPrice: number) => {
      const info = getSymbolInfo(symbol, market);
      const refPrice =
        tickers[symbol]?.price ??
        (candles.length > 0 ? candles[candles.length - 1].close : targetPrice);
      const direction: 'above' | 'below' = targetPrice >= refPrice ? 'above' : 'below';
      const alert: PriceAlert = {
        id: `al_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol,
        market,
        price: targetPrice,
        direction,
        triggered: false,
        createdAt: Date.now(),
      };
      const nextAlerts = [...allPriceAlerts.filter((a) => !a.triggered), alert].slice(-80);
      handleUpdateSettings({ priceAlerts: nextAlerts });
      const formatted = formatPrice(targetPrice, info.pricePrecision);
      showQuickToast(
        `已设置 7×24 价格预警 · ${info.displayCode}`,
        `${direction === 'above' ? '向上突破' : '向下跌破'} ${formatted} 时响铃并后台推送`,
        'info',
        3600
      );
    },
    [allPriceAlerts, candles, handleUpdateSettings, market, showQuickToast, symbol, tickers]
  );

  const handleClearPriceAlerts = useCallback(() => {
    const remaining = allPriceAlerts.filter(
      (a) => !(a.symbol === symbol && a.market === market)
    );
    handleUpdateSettings({ priceAlerts: remaining });
    showQuickToast('已清除当前标的全部价格预警');
  }, [allPriceAlerts, handleUpdateSettings, market, showQuickToast, symbol]);

  // Monitor live tickers and trigger crossed price alerts (also monitored 7x24 on server when unfocused/closed!)
  useEffect(() => {
    const newlyTriggered: { alert: PriceAlert; currentPrice: number }[] = [];
    for (const alert of allPriceAlerts) {
      if (alert.triggered) continue;
      const t = tickers[alert.symbol];
      if (!t || !Number.isFinite(t.price) || t.price <= 0) continue;
      const hit =
        (alert.direction === 'above' && t.price >= alert.price) ||
        (alert.direction === 'below' && t.price <= alert.price);
      if (hit) {
        newlyTriggered.push({ alert, currentPrice: t.price });
      }
    }
    if (newlyTriggered.length === 0) return;

    const hitIds = new Set(newlyTriggered.map((x) => x.alert.id));
    const nextAlerts = allPriceAlerts.map((a) =>
      hitIds.has(a.id) ? { ...a, triggered: true } : a
    );
    handleUpdateSettings({ priceAlerts: nextAlerts });

    playNewsAlertSound();
    const first = newlyTriggered[0];
    const info = getSymbolInfo(first.alert.symbol, first.alert.market);
    const targetFmt = formatPrice(first.alert.price, info.pricePrecision);
    const curFmt = formatPrice(first.currentPrice, info.pricePrecision);
    const title = `🔔 价格预警触发 · ${info.displayCode}`;
    const detail = `已${first.alert.direction === 'above' ? '向上突破' : '向下跌破'}目标价 ${targetFmt}（现价 ${curFmt}）`;
    showQuickToast(title, detail, 'alert', 8000);

    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(title, { body: detail, tag: first.alert.id });
      } catch {
        // ignore browser notification restrictions
      }
    }

    for (const hitItem of newlyTriggered) {
      const hitInfo = getSymbolInfo(hitItem.alert.symbol, hitItem.alert.market);
      const tFmt = formatPrice(hitItem.alert.price, hitInfo.pricePrecision);
      const cFmt = formatPrice(hitItem.currentPrice, hitInfo.pricePrecision);
      void maybeAutoPushWebhook(`alert:${hitItem.alert.id}`, {
        type: 'price_alert',
        symbol: hitItem.alert.symbol,
        market: hitItem.alert.market,
        sentiment: hitItem.alert.direction === 'above' ? 'bullish' : 'bearish',
        title: `${hitInfo.displayCode} 价格${
          hitItem.alert.direction === 'above' ? '向上突破' : '向下跌破'
        } ${tFmt}`,
        summary: `当前实时价 ${cFmt}，已触发设定预警价 ${tFmt}`,
        source: 'OpenTape 实时行情',
        price: hitItem.currentPrice,
        targetPrice: hitItem.alert.price,
        direction: hitItem.alert.direction,
      });
    }
  }, [allPriceAlerts, handleUpdateSettings, maybeAutoPushWebhook, showQuickToast, tickers]);

  const handleToolComplete = useCallback(() => {
    setActiveTool('crosshair');
  }, []);

  const handleRefresh = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  const paperAccount: PaperAccountState = useMemo(() => {
    const raw = settings.paperAccount;
    if (!raw || typeof raw.cash !== 'number') return DEFAULT_PAPER_ACCOUNT;
    return {
      initialCapital: raw.initialCapital || 100000,
      cash: raw.cash,
      realizedPnl: raw.realizedPnl || 0,
      totalFees: raw.totalFees || 0,
      positions: Array.isArray(raw.positions) ? raw.positions : [],
      history: Array.isArray(raw.history) ? raw.history : [],
    };
  }, [settings.paperAccount]);

  const activeLivePrice =
    tickers[symbol]?.price ?? (candles.length > 0 ? candles[candles.length - 1].close : 0);

  const backtestResult = useMemo(() => {
    const isRedUp = settings.colorScheme === 'red-up';
    return runBacktest(candles, strategyConfig, timeframe, market, {
      up: isRedUp ? '#ef5350' : '#26a69a',
      down: isRedUp ? '#26a69a' : '#ef5350',
    });
  }, [candles, strategyConfig, timeframe, market, settings.colorScheme]);

  const activePositionLines = useMemo<ChartPositionLine[]>(() => {
    const lines: ChartPositionLine[] = [];
    const matching = paperAccount.positions.filter(
      (p) => p.symbol === symbol && p.market === market
    );
    for (const pos of matching) {
      lines.push({
        price: pos.entryPrice,
        color: '#2962ff',
        title: `模拟${pos.side === 'long' ? '多仓' : '空仓'}`,
        dashed: false,
      });
      if (pos.takeProfit && pos.takeProfit > 0) {
        lines.push({
          price: pos.takeProfit,
          color: '#26a69a',
          title: '模拟止盈',
          dashed: true,
        });
      }
      if (pos.stopLoss && pos.stopLoss > 0) {
        lines.push({
          price: pos.stopLoss,
          color: '#ef5350',
          title: '模拟止损',
          dashed: true,
        });
      }
    }
    return lines;
  }, [market, paperAccount.positions, symbol]);

  const handlePaperOrder = useCallback(
    (params: {
      side: 'long' | 'short';
      notionalUsd: number;
      stopLossPct: number;
      takeProfitPct: number;
      leverage?: number;
      source?: 'manual' | 'strategy';
      reason?: string;
    }) => {
      const px = activeLivePrice;
      if (!Number.isFinite(px) || px <= 0) {
        showQuickToast('暂无实时报价，无法下单', undefined, 'alert');
        return;
      }
      const feeRate = Math.max(0, strategyConfig.feeBps) / 10000;
      const lev = Math.max(1, Math.min(20, Math.round(params.leverage || 1)));
      const marginBudget = Math.min(params.notionalUsd, paperAccount.cash);
      if (marginBudget < 10) {
        showQuickToast('模拟盘可用现金不足', undefined, 'alert');
        return;
      }
      const notional = (marginBudget * lev) / (1 + feeRate * lev);
      const marginUsed = notional / lev;
      const fee = notional * feeRate;
      const qty = notional / px;
      const liquidationPrice =
        lev > 1
          ? params.side === 'long'
            ? px * (1 - 0.9 / lev)
            : px * (1 + 0.9 / lev)
          : undefined;
      const stopLoss =
        params.stopLossPct > 0
          ? params.side === 'long'
            ? px * (1 - params.stopLossPct / 100)
            : px * (1 + params.stopLossPct / 100)
          : undefined;
      const takeProfit =
        params.takeProfitPct > 0
          ? params.side === 'long'
            ? px * (1 + params.takeProfitPct / 100)
            : px * (1 - params.takeProfitPct / 100)
          : undefined;

      const pos: PaperPosition = {
        id: `pp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol,
        market,
        side: params.side,
        qty,
        entryPrice: px,
        leverage: lev,
        marginUsed,
        liquidationPrice,
        stopLoss,
        takeProfit,
        openedAt: Date.now(),
        source: params.source ?? 'manual',
      };

      const openRecord: PaperTradeRecord = {
        id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol,
        market,
        action: params.side === 'long' ? 'open_long' : 'open_short',
        price: px,
        qty,
        notional,
        fee,
        reason:
          params.reason ??
          (params.source === 'strategy'
            ? '策略自动开仓'
            : lev > 1
            ? `手动 ${lev}x 合约开仓`
            : '手动市价开仓'),
        timestamp: Date.now(),
      };

      const nextAccount: PaperAccountState = {
        ...paperAccount,
        cash: paperAccount.cash - (marginUsed + fee),
        totalFees: paperAccount.totalFees + fee,
        positions: [pos, ...paperAccount.positions],
        history: [openRecord, ...paperAccount.history].slice(0, 150),
      };

      handleUpdateSettings({ paperAccount: nextAccount });
      const info = getSymbolInfo(symbol, market);
      showQuickToast(
        `模拟盘已${params.side === 'long' ? '开多' : '开空'} ${info.displayCode}${lev > 1 ? ` (${lev}x)` : ''}`,
        `成交价 ${formatPrice(px, info.pricePrecision)} · 保证金 $${marginUsed.toFixed(0)} · 名义 $${notional.toFixed(0)}`
      );
    },
    [
      activeLivePrice,
      handleUpdateSettings,
      market,
      paperAccount,
      showQuickToast,
      strategyConfig.feeBps,
      symbol,
    ]
  );

  const handleClosePaperPosition = useCallback(
    (posId: string, reason = '手动市价平仓') => {
      const target = paperAccount.positions.find((p) => p.id === posId);
      if (!target) return;
      const livePx =
        tickers[target.symbol]?.price ??
        (target.symbol === symbol && activeLivePrice > 0 ? activeLivePrice : target.entryPrice);
      const feeRate = Math.max(0, strategyConfig.feeBps) / 10000;
      const costBasis = target.entryPrice * target.qty;
      const marginUsed = target.marginUsed && target.marginUsed > 0 ? target.marginUsed : costBasis;
      const exitNotional = livePx * target.qty;
      const fee = exitNotional * feeRate;
      const grossPnl =
        target.side === 'long'
          ? (livePx - target.entryPrice) * target.qty
          : (target.entryPrice - livePx) * target.qty;
      const netPnl = Math.max(-marginUsed, grossPnl - fee);
      const pnlPct = marginUsed > 0 ? (netPnl / marginUsed) * 100 : 0;

      const closeRecord: PaperTradeRecord = {
        id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol: target.symbol,
        market: target.market,
        action: target.side === 'long' ? 'close_long' : 'close_short',
        price: livePx,
        qty: target.qty,
        notional: exitNotional,
        fee,
        pnl: netPnl,
        pnlPct,
        reason,
        timestamp: Date.now(),
      };

      const nextAccount: PaperAccountState = {
        ...paperAccount,
        cash: paperAccount.cash + Math.max(0, marginUsed + grossPnl - fee),
        realizedPnl: paperAccount.realizedPnl + netPnl,
        totalFees: paperAccount.totalFees + fee,
        positions: paperAccount.positions.filter((p) => p.id !== posId),
        history: [closeRecord, ...paperAccount.history].slice(0, 150),
      };

      handleUpdateSettings({ paperAccount: nextAccount });
      const info = getSymbolInfo(target.symbol, target.market);
      showQuickToast(
        `模拟盘已平仓 ${info.displayCode} (${reason})`,
        `平仓价 ${formatPrice(livePx, info.pricePrecision)} · 盈亏 ${netPnl >= 0 ? '+' : '-'}$${Math.abs(
          netPnl
        ).toFixed(2)} (${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}%)`,
        netPnl >= 0 ? 'info' : 'alert',
        4500
      );
    },
    [
      activeLivePrice,
      handleUpdateSettings,
      paperAccount,
      showQuickToast,
      strategyConfig.feeBps,
      symbol,
      tickers,
    ]
  );

  const handleResetPaperAccount = useCallback(() => {
    handleUpdateSettings({ paperAccount: { ...DEFAULT_PAPER_ACCOUNT } });
    showQuickToast('模拟盘已重置为 $100,000.00 初始资金');
  }, [handleUpdateSettings, showQuickToast]);

  // Monitor open Paper positions for live Stop-Loss / Take-Profit execution
  useEffect(() => {
    if (paperAccount.positions.length === 0) return;
    for (const pos of paperAccount.positions) {
      const livePx = tickers[pos.symbol]?.price;
      if (!livePx || livePx <= 0) continue;
      if (pos.side === 'long') {
        if (pos.stopLoss && livePx <= pos.stopLoss) {
          playNewsAlertSound();
          handleClosePaperPosition(pos.id, '触发硬止损');
          return;
        }
        if (pos.takeProfit && livePx >= pos.takeProfit) {
          playNewsAlertSound();
          handleClosePaperPosition(pos.id, '触发目标止盈');
          return;
        }
      } else {
        if (pos.stopLoss && livePx >= pos.stopLoss) {
          playNewsAlertSound();
          handleClosePaperPosition(pos.id, '触发空单止损');
          return;
        }
        if (pos.takeProfit && livePx <= pos.takeProfit) {
          playNewsAlertSound();
          handleClosePaperPosition(pos.id, '触发空单止盈');
          return;
        }
      }
    }
  }, [handleClosePaperPosition, paperAccount.positions, tickers]);

  // Auto-Paper Strategy execution on live bar signal when toggled ON
  useEffect(() => {
    if (!autoPaperEnabled || candles.length < 10) return;
    const lastBar = candles[candles.length - 1];
    const sig = backtestResult.latestSignal;
    if (sig === 'hold') return;

    const barKey = `${market}:${symbol}:${timeframe}:${lastBar.time}:${sig}`;
    if (lastAutoSignalKeyRef.current === barKey) return;
    lastAutoSignalKeyRef.current = barKey;

    const existingPos = paperAccount.positions.find(
      (p) => p.symbol === symbol && p.market === market
    );

    if (sig === 'buy') {
      if (existingPos && existingPos.side === 'short') {
        handleClosePaperPosition(existingPos.id, '策略信号反手平空');
      } else if (!existingPos && paperAccount.cash >= 100) {
        const alloc = Math.min(
          paperAccount.cash * Math.min(0.5, Math.max(0.1, strategyConfig.positionPct / 100)),
          paperAccount.cash
        );
        handlePaperOrder({
          side: 'long',
          notionalUsd: alloc,
          stopLossPct: strategyConfig.stopLossPct,
          takeProfitPct: strategyConfig.takeProfitPct,
          source: 'strategy',
          reason: `策略自动买入 (${strategyConfig.strategyId})`,
        });
      }
    } else if (sig === 'sell') {
      if (existingPos && existingPos.side === 'long') {
        handleClosePaperPosition(existingPos.id, '策略信号自动平多');
      } else if (!existingPos && strategyConfig.allowShort && paperAccount.cash >= 100) {
        const alloc = Math.min(
          paperAccount.cash * Math.min(0.5, Math.max(0.1, strategyConfig.positionPct / 100)),
          paperAccount.cash
        );
        handlePaperOrder({
          side: 'short',
          notionalUsd: alloc,
          stopLossPct: strategyConfig.stopLossPct,
          takeProfitPct: strategyConfig.takeProfitPct,
          source: 'strategy',
          reason: `策略自动做空 (${strategyConfig.strategyId})`,
        });
      }
    }
  }, [
    autoPaperEnabled,
    backtestResult.latestSignal,
    candles,
    handleClosePaperPosition,
    handlePaperOrder,
    market,
    paperAccount.cash,
    paperAccount.positions,
    strategyConfig.allowShort,
    strategyConfig.positionPct,
    strategyConfig.stopLossPct,
    strategyConfig.strategyId,
    strategyConfig.takeProfitPct,
    symbol,
    timeframe,
  ]);

  const handleToggleQuantTab = useCallback(
    (targetTab: QuantDrawerTab) => {
      setQuantOpen((prevOpen) => {
        if (prevOpen && quantTab === targetTab) return false;
        setQuantTab(targetTab);
        return true;
      });
    },
    [quantTab]
  );

  // Sync 7x24 Server Daemon state on login & periodically when drawer is open
  const refreshDaemonState = useCallback(async () => {
    try {
      const data = await fetchQuantDaemonState();
      setDaemonStats(data.daemon);
      setServerTasks(data.tasks);
      setServerEvents(data.events);
      if (data.paperAccount || data.priceAlerts) {
        setSettings((prev) => ({
          ...prev,
          ...(data.paperAccount ? { paperAccount: data.paperAccount } : {}),
          ...(Array.isArray(data.priceAlerts) ? { priceAlerts: data.priceAlerts } : {}),
        }));
      }
    } catch {
      // ignore transient network errors
    }
  }, []);

  useEffect(() => {
    if (!vaultReady) return;
    void refreshDaemonState();
    const pollMs = quantOpen && quantTab === 'daemon' ? 12000 : 45000;
    const id = window.setInterval(() => {
      void refreshDaemonState();
    }, pollMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshDaemonState();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [quantOpen, quantTab, refreshDaemonState, vaultReady]);

  const handleDeployServerTask = useCallback(
    async (opts: {
      intervalSeconds: number;
      pushWebhook: boolean;
      autoPaper: boolean;
      autoExchange?: boolean;
      exchangeNotionalUsd?: number;
      exchangeLeverage?: number;
      exchangeMarginMode?: 'isolated' | 'cross';
      requireAiConfirm: boolean;
    }) => {
      const info = getSymbolInfo(symbol, market);
      const stratMeta = STRATEGY_LIST.find((s) => s.id === strategyConfig.strategyId);
      const newTask: ServerStrategyTask = {
        id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: `${info.displayCode} ${stratMeta?.shortName ?? strategyConfig.strategyId}`,
        symbol,
        market,
        timeframe,
        enabled: true,
        intervalSeconds: opts.intervalSeconds,
        pushWebhook: opts.pushWebhook,
        autoPaper: opts.autoPaper,
        autoExchange: Boolean(opts.autoExchange),
        exchangeNotionalUsd: opts.exchangeNotionalUsd,
        exchangeLeverage: opts.exchangeLeverage,
        exchangeMarginMode: opts.exchangeMarginMode,
        requireAiConfirm: opts.requireAiConfirm,
        strategy: { ...strategyConfig },
        createdAt: Date.now(),
      };
      setDaemonBusy(true);
      try {
        const saved = await saveServerStrategyTasks([newTask, ...serverTasks]);
        setDaemonStats(saved.daemon);
        setServerTasks(saved.tasks);
        setServerEvents(saved.events);
        showQuickToast(
          `已部署 7×24 后台策略 · ${info.displayCode}`,
          `每 ${opts.intervalSeconds}s 自动巡检，关闭网页后仍持续运行`
        );
      } catch (err) {
        showQuickToast(
          '部署后台策略失败',
          err instanceof Error ? err.message : '请重试',
          'alert'
        );
      } finally {
        setDaemonBusy(false);
      }
    },
    [market, serverTasks, showQuickToast, strategyConfig, symbol, timeframe]
  );

  const handleToggleServerTask = useCallback(
    async (taskId: string) => {
      const next = serverTasks.map((t) =>
        t.id === taskId ? { ...t, enabled: !t.enabled } : t
      );
      setServerTasks(next);
      try {
        const saved = await saveServerStrategyTasks(next);
        setDaemonStats(saved.daemon);
        setServerTasks(saved.tasks);
      } catch (err) {
        showQuickToast('更新任务状态失败', err instanceof Error ? err.message : '', 'alert');
      }
    },
    [serverTasks, showQuickToast]
  );

  const handleDeleteServerTask = useCallback(
    async (taskId: string) => {
      const next = serverTasks.filter((t) => t.id !== taskId);
      setServerTasks(next);
      try {
        const saved = await saveServerStrategyTasks(next);
        setDaemonStats(saved.daemon);
        setServerTasks(saved.tasks);
        showQuickToast('已删除后台策略任务');
      } catch (err) {
        showQuickToast('删除任务失败', err instanceof Error ? err.message : '', 'alert');
      }
    },
    [serverTasks, showQuickToast]
  );

  const handleRunServerTasksNow = useCallback(
    async (taskId?: string) => {
      setDaemonBusy(true);
      try {
        const res = await runServerTasksNow(taskId || '');
        setDaemonStats(res.daemon);
        setServerTasks(res.tasks);
        setServerEvents(res.events);
        if (res.paperAccount) {
          setSettings((prev) => ({ ...prev, paperAccount: res.paperAccount! }));
        }
        const okCount = res.results.filter((r) => r.ok).length;
        const sigs = res.results.filter((r) => r.ok && r.signal && r.signal !== 'hold');
        showQuickToast(
          `7×24 后台巡检完成 (${okCount}/${res.results.length})`,
          sigs.length > 0
            ? `触发 ${sigs.length} 条信号：${sigs.map((s) => `${s.symbol} ${s.signal}`).join(', ')}`
            : '当前最新 K 线均处于观望状态'
        );
      } catch (err) {
        showQuickToast('巡检失败', err instanceof Error ? err.message : '', 'alert');
      } finally {
        setDaemonBusy(false);
      }
    },
    [showQuickToast]
  );

  const handleClearServerEvents = useCallback(async () => {
    try {
      await clearServerSignalEvents();
      setServerEvents([]);
      showQuickToast('已清空后台触发日志');
    } catch {
      // ignore
    }
  }, [showQuickToast]);

  const handleChartContextMenu = useCallback(
    (payload: ChartContextMenuPayload) => {
      const info = getSymbolInfo(symbol, market);
      const formattedPrice =
        payload.price !== null ? formatPrice(payload.price, info.pricePrecision) : null;

      const entries: ContextMenuEntry[] = [
        {
          type: 'header',
          label: formattedPrice
            ? `${info.displayCode} · ${timeframe.toUpperCase()} · ${formattedPrice}`
            : `${info.displayCode} · ${timeframe.toUpperCase()}`,
        },
        {
          type: 'item',
          label: '重置图表视图',
          shortcut: 'Alt+R',
          icon: <Maximize2 size={14} />,
          onClick: () => {
            setAutoScale(true);
            chartRef.current?.fitContent();
          },
        },
        {
          type: 'item',
          label: '刷新实时行情',
          icon: <RefreshCw size={14} />,
          onClick: handleRefresh,
        },
      ];

      if (payload.price !== null && formattedPrice) {
        const clickedPrice = payload.price;
        entries.push(
          { type: 'divider' },
          {
            type: 'item',
            label: `复制价格 ${formattedPrice}`,
            icon: <Copy size={14} />,
            onClick: () => copyToClipboard(formattedPrice, `已复制 ${info.displayCode} 价格`),
          },
          {
            type: 'item',
            label: `在 ${formattedPrice} 添加水平线`,
            icon: <Minus size={14} />,
            onClick: () => {
              handleAddDrawing({
                id: `hl_${Date.now()}`,
                type: 'hline',
                price: clickedPrice,
                color: '#2962ff',
              });
              showQuickToast(`已添加支撑/阻力线 · ${formattedPrice}`);
            },
          },
          {
            type: 'item',
            label: `在 ${formattedPrice} 添加价格预警`,
            icon: <Bell size={14} />,
            onClick: () => handleAddPriceAlert(clickedPrice),
          }
        );
      }

      if (currentAlerts.length > 0) {
        entries.push({
          type: 'item',
          label: `清除全部价格预警 (${currentAlerts.length})`,
          icon: <BellOff size={14} />,
          danger: true,
          onClick: handleClearPriceAlerts,
        });
      }

      entries.push(
        { type: 'divider' },
        {
          type: 'item',
          label: '十字光标',
          icon: <Crosshair size={14} />,
          checked: activeTool === 'crosshair',
          onClick: () => setActiveTool('crosshair'),
        },
        {
          type: 'item',
          label: '画趋势线',
          icon: <TrendingUp size={14} />,
          checked: activeTool === 'trendline',
          onClick: () => setActiveTool('trendline'),
        },
        {
          type: 'item',
          label: '涨跌幅测距尺',
          icon: <Ruler size={14} />,
          checked: activeTool === 'measure',
          onClick: () => setActiveTool('measure'),
        },
        {
          type: 'item',
          label: '磁铁吸附 (OHLC)',
          icon: <Magnet size={14} />,
          checked: magnetMode,
          onClick: () => setMagnetMode((m) => !m),
        }
      );

      if (currentDrawings.length > 0) {
        entries.push({
          type: 'item',
          label: `移除全部画线 (${currentDrawings.length})`,
          icon: <Trash2 size={14} />,
          danger: true,
          onClick: () => {
            handleClearDrawings();
            showQuickToast('已清除当前标的全部画线');
          },
        });
      }

      entries.push(
        { type: 'divider' },
        { type: 'header', label: '图表样式与坐标' },
        {
          type: 'item',
          label: '蜡烛图',
          icon: <BarChart2 size={14} />,
          checked: chartType === 'candlestick',
          onClick: () => setChartType('candlestick'),
        },
        {
          type: 'item',
          label: '空心蜡烛',
          icon: <BarChart2 size={14} />,
          checked: chartType === 'hollow',
          onClick: () => setChartType('hollow'),
        },
        {
          type: 'item',
          label: '折线图',
          icon: <LineChart size={14} />,
          checked: chartType === 'line',
          onClick: () => setChartType('line'),
        },
        {
          type: 'item',
          label: '面积图',
          icon: <Activity size={14} />,
          checked: chartType === 'area',
          onClick: () => setChartType('area'),
        },
        { type: 'divider' },
        {
          type: 'item',
          label: '对数坐标 (Log)',
          checked: priceScaleMode === 'log',
          onClick: () => setPriceScaleMode((m) => (m === 'log' ? 'normal' : 'log')),
        },
        {
          type: 'item',
          label: '百分比坐标 (%)',
          checked: priceScaleMode === 'percent',
          onClick: () => setPriceScaleMode((m) => (m === 'percent' ? 'normal' : 'percent')),
        },
        {
          type: 'item',
          label: '自动缩放 (Auto)',
          checked: autoScale,
          onClick: () => setAutoScale((a) => !a),
        },
        { type: 'divider' },
        watchlistKeySet.has(`${market}:${symbol}`)
          ? {
              type: 'item',
              label: `从自选行情移除 ${info.displayCode}`,
              icon: <Trash2 size={14} />,
              danger: true,
              onClick: () => handleRemoveFromWatchlist(info),
            }
          : {
              type: 'item',
              label: `将 ${info.displayCode} 添加到自选行情`,
              icon: <Plus size={14} />,
              onClick: () => handleAddToWatchlist(symbol, market),
            },
        {
          type: 'item',
          label: `AI 深度诊断 ${info.displayCode}`,
          icon: <Sparkles size={14} />,
          onClick: () => setAiDeskOpen(true),
        },
        {
          type: 'item',
          label: '打开策略回测 / 模拟盘',
          icon: <Activity size={14} />,
          onClick: () => {
            setQuantTab('backtest');
            setQuantOpen(true);
          },
        },
        {
          type: 'item',
          label: '导出图表快照 (PNG)',
          icon: <Camera size={14} />,
          onClick: () => chartRef.current?.downloadScreenshot(),
        },
        {
          type: 'item',
          label: '图表设置...',
          shortcut: 'Ctrl+,',
          icon: <Settings size={14} />,
          onClick: () => handleOpenSettings('appearance'),
        }
      );

      setContextMenu({
        x: payload.clientX,
        y: payload.clientY,
        entries,
      });
    },
    [
      activeTool,
      autoScale,
      chartType,
      copyToClipboard,
      currentAlerts.length,
      currentDrawings.length,
      handleAddDrawing,
      handleAddPriceAlert,
      handleAddToWatchlist,
      handleClearDrawings,
      handleClearPriceAlerts,
      handleOpenSettings,
      handleRefresh,
      handleRemoveFromWatchlist,
      magnetMode,
      market,
      priceScaleMode,
      showQuickToast,
      symbol,
      timeframe,
      watchlistKeySet,
    ]
  );

  const handleWatchlistRowContextMenu = useCallback(
    (e: React.MouseEvent, item: SymbolInfo) => {
      const t = tickers[item.symbol];
      const priceText = t ? formatPrice(t.price, item.pricePrecision) : '';
      const chgText = t
        ? `${t.changePercent24h >= 0 ? '+' : ''}${t.changePercent24h.toFixed(2)}%`
        : '';
      const isMonitored = newsConfig.targets.some(
        (x) => x.symbol === item.symbol && x.market === item.market
      );

      const entries: ContextMenuEntry[] = [
        { type: 'header', label: `${item.displayCode} · ${item.name}` },
        {
          type: 'item',
          label: '打开 K 线图表',
          icon: <LineChart size={14} />,
          onClick: () => handleSelectSymbol(item.symbol, item.market),
        },
        {
          type: 'item',
          label: priceText ? `复制代码与最新价 (${priceText})` : '复制标的代码',
          icon: <Copy size={14} />,
          onClick: () => {
            const payload = priceText
              ? `${item.displayCode} ${priceText} (${chgText})`
              : item.displayCode;
            copyToClipboard(payload, `已复制 ${item.displayCode}`);
          },
        },
        { type: 'divider' },
        {
          type: 'item',
          label: isMonitored ? '移出新闻监控目标' : '加入新闻监控目标',
          icon: <Radio size={14} />,
          checked: isMonitored,
          onClick: () => {
            const nextTargets = isMonitored
              ? newsConfig.targets.filter(
                  (x) => !(x.symbol === item.symbol && x.market === item.market)
                )
              : [...newsConfig.targets, { symbol: item.symbol, market: item.market }];
            handleUpdateNewsConfig({ targets: nextTargets });
            showQuickToast(
              isMonitored
                ? `已从新闻监控移出 ${item.displayCode}`
                : `已加入新闻监控目标 · ${item.displayCode}`
            );
          },
        },
        {
          type: 'item',
          label: 'AI 盘面诊断该标的',
          icon: <Sparkles size={14} />,
          onClick: () => {
            handleSelectSymbol(item.symbol, item.market);
            setAiDeskOpen(true);
          },
        },
        {
          type: 'item',
          label: 'Jev 立即扫描该标的',
          icon: <Zap size={14} />,
          onClick: () => handleJevScanWatchlist([item]),
        },
        { type: 'divider' },
        {
          type: 'item',
          label: `从自选行情移除 ${item.displayCode}`,
          icon: <Trash2 size={14} />,
          danger: true,
          onClick: () => handleRemoveFromWatchlist(item),
        },
        ...(removedWatchlistKeys.length > 0
          ? [
              {
                type: 'item' as const,
                label: `恢复默认自选列表 (${removedWatchlistKeys.length})`,
                icon: <RefreshCw size={14} />,
                onClick: handleRestoreDefaultWatchlist,
              },
            ]
          : []),
      ];

      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        entries,
      });
    },
    [
      copyToClipboard,
      handleJevScanWatchlist,
      handleRemoveFromWatchlist,
      handleRestoreDefaultWatchlist,
      handleSelectSymbol,
      handleUpdateNewsConfig,
      newsConfig.targets,
      removedWatchlistKeys.length,
      showQuickToast,
      tickers,
    ]
  );

  const handleGlobalContextMenu = useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      target.closest('input, textarea, [contenteditable="true"], .tv-ai-markdown')
    ) {
      return;
    }
    e.preventDefault();
    setContextMenu(null);
  }, []);

  return (
    <div className="tv-app" onContextMenu={handleGlobalContextMenu}>
      <TopToolbar
        market={market}
        symbol={symbol}
        ticker={tickers[symbol]}
        timeframe={timeframe}
        chartType={chartType}
        indicators={indicators}
        connectionStatus={connectionStatus}
        activeProviderLabel={
          market === 'us'
            ? finnhubConnected
              ? `${activeProviderLabel} · Finnhub WS`
              : `${activeProviderLabel}实时`
            : activeProviderLabel
        }
        proxyEnabled={settings.proxyEnabled}
        newsMonitoring={newsConfig.enabled && newsConfig.intervalSeconds > 0}
        unreadNewsCount={unreadNewsCount}
        user={user}
        theme={settings.theme}
        showWatchlist={showWatchlist}
        onOpenSymbolSearch={() => {
          setSearchMode('switch');
          setSearchOpen(true);
        }}
        onOpenSettings={handleOpenSettings}
        onOpenNewsMonitor={handleOpenNewsMonitor}
        onOpenAIDesk={() => setAiDeskOpen(true)}
        onLogout={onLogout}
        onTimeframeChange={setTimeframe}
        onChartTypeChange={setChartType}
        onToggleIndicator={handleToggleIndicator}
        onRefresh={handleRefresh}
        onToggleTheme={() =>
          handleUpdateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
        }
        onFitContent={() => chartRef.current?.fitContent()}
        onScreenshot={() => chartRef.current?.downloadScreenshot()}
        onToggleWatchlist={() => setShowWatchlist((s) => !s)}
      />

      <div className="tv-workspace">
        <LeftToolbar
          activeTool={activeTool}
          magnetMode={magnetMode}
          drawingCount={currentDrawings.length}
          onSelectTool={setActiveTool}
          onToggleMagnet={() => setMagnetMode((m) => !m)}
          onClearDrawings={handleClearDrawings}
        />

        <main className="tv-center">
          <ChartCanvas
            ref={chartRef}
            market={market}
            symbol={symbol}
            timeframe={timeframe}
            candles={candles}
            loading={loading}
            errorMessage={errorMessage}
            chartType={chartType}
            indicators={indicators}
            theme={settings.theme}
            colorScheme={settings.colorScheme}
            showGrid={settings.showGrid}
            showPriceLine={settings.showPriceLine}
            crosshairMagnet={settings.crosshairMagnet}
            priceScaleMode={priceScaleMode}
            autoScale={autoScale}
            connectionStatus={connectionStatus}
            activeTool={activeTool}
            magnetMode={magnetMode}
            drawings={currentDrawings}
            alerts={currentAlerts}
            strategyMarkers={quantOpen && showMarkersOnChart ? backtestResult.markers : []}
            positionLines={activePositionLines}
            onAddDrawing={handleAddDrawing}
            onToolComplete={handleToolComplete}
            onChartContextMenu={handleChartContextMenu}
            onRetry={handleRefresh}
          />

          <QuantLabDrawer
            open={quantOpen}
            activeTab={quantTab}
            symbol={symbol}
            market={market}
            timeframe={timeframe}
            candles={candles}
            currentPrice={activeLivePrice}
            tickers={tickers}
            settings={settings}
            secretStatus={secretStatus}
            strategyConfig={strategyConfig}
            backtestResult={backtestResult}
            showMarkersOnChart={showMarkersOnChart}
            paperAccount={paperAccount}
            autoPaperEnabled={autoPaperEnabled}
            daemonStats={daemonStats}
            serverTasks={serverTasks}
            serverEvents={serverEvents}
            daemonBusy={daemonBusy}
            webhookConfigured={webhookConfigured}
            onChangeTab={setQuantTab}
            onClose={() => setQuantOpen(false)}
            onUpdateSettings={handleUpdateSettings}
            onSaveSecret={handleSaveSecret}
            onDeleteSecret={handleDeleteSecret}
            onUpdateStrategy={(patch) => setStrategyConfig((prev) => ({ ...prev, ...patch }))}
            onToggleMarkersOnChart={() => setShowMarkersOnChart((v) => !v)}
            onToggleAutoPaper={() => setAutoPaperEnabled((v) => !v)}
            onPaperOrder={handlePaperOrder}
            onClosePaperPosition={handleClosePaperPosition}
            onResetPaperAccount={handleResetPaperAccount}
            onDeployServerTask={handleDeployServerTask}
            onToggleServerTask={handleToggleServerTask}
            onDeleteServerTask={handleDeleteServerTask}
            onRunServerTasksNow={handleRunServerTasksNow}
            onClearServerEvents={handleClearServerEvents}
            onOpenWebhookSettings={() => handleOpenSettings('webhook')}
            onSelectSymbol={handleSelectSymbol}
          />

          <BottomBar
            priceScaleMode={priceScaleMode}
            autoScale={autoScale}
            quantOpen={quantOpen}
            quantTab={quantTab}
            paperPositionCount={paperAccount.positions.length}
            activeDaemonTaskCount={serverTasks.filter((t) => t.enabled).length}
            onSelectRange={(bars) => chartRef.current?.setVisibleBars(bars)}
            onPriceScaleModeChange={setPriceScaleMode}
            onToggleAutoScale={() => setAutoScale((a) => !a)}
            onToggleQuantTab={handleToggleQuantTab}
          />
        </main>

        {showWatchlist && (
          <div className="tv-right-sidebar">
            <div className="tv-sidebar-tabs">
              <button
                className={`tv-sidebar-tab ${rightTab === 'watchlist' ? 'active' : ''}`}
                onClick={() => setRightTab('watchlist')}
              >
                <span>自选行情</span>
              </button>
              <button
                className={`tv-sidebar-tab ${rightTab === 'news' ? 'active' : ''}`}
                onClick={() => setRightTab('news')}
              >
                {newsConfig.enabled && newsConfig.intervalSeconds > 0 && (
                  <span className="tv-dot live" style={{ width: 6, height: 6 }} />
                )}
                <span>新闻监控</span>
                {unreadNewsCount > 0 && (
                  <span className="tv-unread-pill">{unreadNewsCount > 99 ? '99+' : unreadNewsCount}</span>
                )}
              </button>
            </div>

            {rightTab === 'watchlist' ? (
              <WatchlistPanel
                activeMarket={market}
                activeSymbol={symbol}
                customSymbols={mergedCustomSymbols}
                removedKeys={removedWatchlistKeys}
                tickers={tickers}
                jevRegimes={jevRegimes}
                jevConfigured={jevConfigured}
                jevScanning={jevScanningWatchlist}
                onScanRegimes={handleJevScanWatchlist}
                onSelectSymbol={handleSelectSymbol}
                onOpenAddSymbol={() => {
                  setSearchMode('add');
                  setSearchOpen(true);
                }}
                onRemoveSymbol={handleRemoveFromWatchlist}
                onRowContextMenu={handleWatchlistRowContextMenu}
                onRestoreDefaults={handleRestoreDefaultWatchlist}
              />
            ) : (
              <NewsMonitorPanel
                activeSymbol={symbol}
                activeMarket={market}
                config={newsConfig}
                articles={newsArticles}
                aiInsights={aiInsights}
                analyzingIds={analyzingIds}
                aiConfigured={aiConfigured}
                webhookConfigured={webhookConfigured}
                jevScores={jevScores}
                jevConfigured={jevConfigured}
                jevScreening={jevScreeningNews}
                sources={newsSources}
                lastFetchedAt={newsLastFetchedAt}
                collecting={newsCollecting}
                error={newsError}
                onUpdateConfig={handleUpdateNewsConfig}
                onCollectNow={runNewsCollection}
                onAnalyzeNews={handleAnalyzeNews}
                onPushNewsWebhook={handleManualPushNewsWebhook}
                onBatchAnalyzeTop={handleBatchAnalyzeTop}
                onJevScreenBatch={handleJevScreenBatch}
                onSelectSymbol={handleSelectSymbol}
                onMarkAllRead={handleMarkAllNewsRead}
              />
            )}
          </div>
        )}
      </div>

      {breakingToast && (
        <div className="tv-breaking-toast">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="tv-news-newdot">突发监控</span>
              <span style={{ fontWeight: 700, fontSize: 12, color: 'var(--text-bright)' }}>
                {breakingToast.symbol} · {breakingToast.source}
              </span>
            </div>
            <button
              className="tv-target-chip-x"
              onClick={() => setBreakingToast(null)}
              title="关闭"
            >
              ✕
            </button>
          </div>
          <a
            href={breakingToast.url}
            target="_blank"
            rel="noopener noreferrer"
            className="tv-news-title"
          >
            {breakingToast.title}
          </a>
        </div>
      )}

      {quickToast && (
        <div
          className={`tv-quick-toast ${quickToast.tone === 'alert' ? 'alert' : ''} ${
            quickToast.onAction ? 'interactive' : ''
          }`}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div className="tv-quick-toast-title">{quickToast.title}</div>
              {quickToast.detail && <div className="tv-quick-toast-detail">{quickToast.detail}</div>}
            </div>
            {quickToast.actionLabel && quickToast.onAction && (
              <button
                className="tv-toast-action-btn"
                onClick={() => {
                  const fn = quickToast.onAction;
                  setQuickToast(null);
                  fn?.();
                }}
              >
                {quickToast.actionLabel}
              </button>
            )}
          </div>
        </div>
      )}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          entries={contextMenu.entries}
          onClose={() => setContextMenu(null)}
        />
      )}

      <SymbolSearchModal
        open={searchOpen}
        mode={searchMode}
        activeSymbol={symbol}
        activeMarket={market}
        watchlistKeys={watchlistKeySet}
        tickers={tickers}
        onClose={() => setSearchOpen(false)}
        onSelect={handleSelectSymbol}
        onToggleWatchlist={handleToggleWatchlist}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        user={user}
        settings={settings}
        secretStatus={secretStatus}
        onUpdate={handleUpdateSettings}
        onSaveSecret={handleSaveSecret}
        onDeleteSecret={handleDeleteSecret}
        onReset={handleResetSettings}
        onClose={() => setSettingsOpen(false)}
      />

      <AIDeskModal
        open={aiDeskOpen}
        symbol={symbol}
        market={market}
        timeframe={timeframe}
        candles={candles}
        ticker={tickers[symbol]}
        newsArticles={newsArticles}
        settings={settings}
        secretStatus={secretStatus}
        onClose={() => setAiDeskOpen(false)}
        onOpenAISettings={() => {
          setAiDeskOpen(false);
          handleOpenSettings('ai');
        }}
      />
    </div>
  );
}

export function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [authLoadErr, setAuthLoadErr] = useState<string | null>(null);

  useEffect(() => {
    const hint = loadLocalThemeHint();
    document.documentElement.setAttribute('data-theme', hint.theme);
    document.documentElement.setAttribute('data-color-scheme', hint.colorScheme);
    fetchAuthStatus()
      .then(setAuth)
      .catch((err) =>
        setAuthLoadErr(err instanceof Error ? err.message : '无法连接认证服务')
      );
  }, []);

  const handleLogout = useCallback(async () => {
    await logoutAccount();
    setAuth((prev) =>
      prev
        ? { ...prev, authenticated: false, user: null }
        : {
            authEnforced: true,
            googleConfigured: true,
            authenticated: false,
            user: null,
            callbackUrl: `${window.location.origin}/api/auth/google/callback`,
          }
    );
  }, []);

  if (authLoadErr) {
    return (
      <div className="tv-login-page">
        <div className="tv-login-card">
          <div className="tv-login-title">认证服务不可用</div>
          <div className="tv-probe-box error">{authLoadErr}</div>
        </div>
      </div>
    );
  }

  if (!auth) {
    return (
      <div className="tv-login-page">
        <div className="tv-loading-badge" style={{ position: 'static', transform: 'none' }}>
          <span className="tv-spinner" />
          <span>正在验证 Google 登录状态...</span>
        </div>
      </div>
    );
  }

  if (!auth.authenticated || !auth.user) {
    return (
      <LoginScreen
        googleConfigured={auth.googleConfigured}
        callbackUrl={auth.callbackUrl}
      />
    );
  }

  return <TradingTerminal user={auth.user} onLogout={handleLogout} />;
}

export default App;
