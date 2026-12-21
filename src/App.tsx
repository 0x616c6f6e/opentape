import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Candle,
  ChartType,
  ConnectionStatus,
  DEFAULT_CRYPTO_SYMBOLS,
  DEFAULT_US_SYMBOLS,
  DrawingItem,
  DrawingTool,
  getSymbolInfo,
  getTimeframeSeconds,
  IndicatorConfig,
  MarketType,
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
  loadLocalThemeHint,
  saveLocalThemeHint,
} from './types/settings';
import {
  fetchBinanceKlines,
  fetchBinanceTickers,
  subscribeBinanceKline,
  subscribeBinanceMiniTickers,
} from './services/binanceService';
import {
  fetchUSStockKlines,
  fetchUSStockTickers,
  subscribeFinnhubTrades,
  subscribeUSStockPolling,
} from './services/usStockService';
import { TopToolbar } from './components/TopToolbar';
import { LeftToolbar } from './components/LeftToolbar';
import { ChartCanvas, ChartCanvasHandle } from './components/ChartCanvas';
import { WatchlistPanel } from './components/WatchlistPanel';
import { BottomBar } from './components/BottomBar';
import { SymbolSearchModal } from './components/SymbolSearchModal';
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

  // Proactive target news monitoring state (synced per Google account)
  const [newsConfig, setNewsConfig] = useState<NewsMonitorConfig>(() => ({ ...DEFAULT_NEWS_CONFIG }));
  const [newsArticles, setNewsArticles] = useState<NewsArticle[]>([]);
  const [newsSources, setNewsSources] = useState<string[]>([]);
  const [newsLastFetchedAt, setNewsLastFetchedAt] = useState<number | null>(null);
  const [newsCollecting, setNewsCollecting] = useState<boolean>(false);
  const [newsError, setNewsError] = useState<string | null>(null);
  const [breakingToast, setBreakingToast] = useState<NewsArticle | null>(null);
  const seenNewsIdsRef = useRef<Set<string>>(new Set());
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

  const [priceScaleMode, setPriceScaleMode] = useState<PriceScaleMode>('normal');
  const [autoScale, setAutoScale] = useState<boolean>(true);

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
        setSettings({
          ...DEFAULT_SETTINGS,
          ...(vault.preferences || {}),
          finnhubKey: '',
          aiApiKey: '',
          jevApiKey: '',
          proxyUrl: '',
        });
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

  // Global shortcuts: Ctrl+K (search), Ctrl+, (settings)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if ((e.metaKey || e.ctrlKey) && e.key === ',') {
        e.preventDefault();
        setSettingsOpen((prev) => !prev);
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

  const aiConfigured = Boolean(
    settings.aiBaseUrl.trim() &&
      (settings.aiModelStandard.trim() || settings.aiModel.trim()) &&
      (secretStatus.aiApiKey.configured || settings.aiProvider === 'custom')
  );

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

  const handleAnalyzeNews = useCallback(
    async (article: NewsArticle, tier: AITier = 'L2') => {
      if (!aiConfigured) {
        handleOpenSettings('ai');
        return;
      }
      setAnalyzingIds((prev) => ({ ...prev, [article.id]: true }));
      try {
        const insight = await analyzeNewsWithAI(article, settings, tier);
        setAiInsights((prev) => ({ ...prev, [article.id]: insight }));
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
    [aiConfigured, handleOpenSettings, settings]
  );

  const handleBatchAnalyzeTop = useCallback(
    async (items: NewsArticle[]) => {
      if (!aiConfigured) {
        handleOpenSettings('ai');
        return;
      }
      // Batch news screening uses ultra-fast L1 tier + dedicated translator
      const pending = items.filter((a) => !aiInsights[a.id] && !analyzingIds[a.id]);
      for (const item of pending) {
        await handleAnalyzeNews(item, 'L1');
      }
    },
    [aiConfigured, aiInsights, analyzingIds, handleAnalyzeNews, handleOpenSettings]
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

        if (settings.aiAutoAnalyzeNews && aiConfigured) {
          handleAnalyzeNews(top, 'L1');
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
    aiConfigured,
    handleAnalyzeNews,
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

      // Crypto via Binance live REST (+ optional proxy) & WebSocket
      try {
        const liveData = await fetchBinanceKlines(symbol, timeframe, 400, settings.proxyEnabled);
        if (cancelled) return;
        setCandles(liveData);
        setLoading(false);
        setActiveProviderLabel('币安实时 WebSocket');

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

        unsubscribe = subscribeBinanceKline(symbol, timeframe, {
          onOpen: () => {
            if (!cancelled) setConnectionStatus('live');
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
        });
      } catch (err) {
        if (cancelled) return;
        setCandles([]);
        setLoading(false);
        setConnectionStatus('error');
        setErrorMessage(
          `无法连接币安公开行情接口（${
            err instanceof Error ? err.message : '网络错误'
          }），可在右上角「设置 → 行情与代理」中配置本地 HTTP 代理。`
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
    settings.usRefreshSeconds,
    settings.proxyEnabled,
    reloadNonce,
  ]);

  const allUsSymbols = useMemo(() => {
    const extras = customSymbols.filter(
      (s) => s.market === 'us' && !DEFAULT_US_SYMBOLS.some((b) => b.symbol === s.symbol)
    );
    return [...DEFAULT_US_SYMBOLS, ...extras];
  }, [customSymbols]);

  const allCryptoSymbols = useMemo(() => {
    const extras = customSymbols.filter(
      (s) => s.market === 'crypto' && !DEFAULT_CRYPTO_SYMBOLS.some((b) => b.symbol === s.symbol)
    );
    return [...DEFAULT_CRYPTO_SYMBOLS, ...extras];
  }, [customSymbols]);

  // Unified Watchlist live quotes: US Stocks
  useEffect(() => {
    if (!vaultReady) return;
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

  // Unified Watchlist live quotes: Crypto
  useEffect(() => {
    if (!vaultReady) return;
    let cancelled = false;
    let cleanupWs: (() => void) | null = null;
    const symList = allCryptoSymbols.map((s) => s.symbol);

    fetchBinanceTickers(symList, settings.proxyEnabled)
      .then((liveTickers) => {
        if (cancelled) return;
        setTickers((prev) => ({ ...prev, ...liveTickers }));
        cleanupWs = subscribeBinanceMiniTickers(symList, (sym, partial) => {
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
  }, [vaultReady, vaultVersion, allCryptoSymbols, settings.proxyEnabled, reloadNonce]);

  const handleSelectSymbol = useCallback((nextSym: string, targetMarket: MarketType) => {
    const normalized = nextSym.toUpperCase();
    setActiveItem({ symbol: normalized, market: targetMarket });

    const defaults = targetMarket === 'us' ? DEFAULT_US_SYMBOLS : DEFAULT_CRYPTO_SYMBOLS;
    if (!defaults.some((s) => s.symbol === normalized)) {
      setCustomSymbols((prev) =>
        prev.some((s) => s.symbol === normalized && s.market === targetMarket)
          ? prev
          : [...prev, getSymbolInfo(normalized, targetMarket)]
      );
    }
  }, []);

  const handleToggleIndicator = useCallback((key: keyof IndicatorConfig) => {
    setIndicators((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const drawingKey = `${market}:${symbol}`;
  const currentDrawings = drawingsByKey[drawingKey] ?? [];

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

  const handleToolComplete = useCallback(() => {
    setActiveTool('crosshair');
  }, []);

  const handleRefresh = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  return (
    <div className="tv-app">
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
        onOpenSymbolSearch={() => setSearchOpen(true)}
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
            onAddDrawing={handleAddDrawing}
            onToolComplete={handleToolComplete}
            onRetry={handleRefresh}
          />

          <BottomBar
            priceScaleMode={priceScaleMode}
            autoScale={autoScale}
            onSelectRange={(bars) => chartRef.current?.setVisibleBars(bars)}
            onPriceScaleModeChange={setPriceScaleMode}
            onToggleAutoScale={() => setAutoScale((a) => !a)}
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
                customSymbols={customSymbols}
                tickers={tickers}
                jevRegimes={jevRegimes}
                jevConfigured={jevConfigured}
                jevScanning={jevScanningWatchlist}
                onScanRegimes={handleJevScanWatchlist}
                onSelectSymbol={handleSelectSymbol}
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

      <SymbolSearchModal
        open={searchOpen}
        activeSymbol={symbol}
        activeMarket={market}
        tickers={tickers}
        onClose={() => setSearchOpen(false)}
        onSelect={handleSelectSymbol}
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
