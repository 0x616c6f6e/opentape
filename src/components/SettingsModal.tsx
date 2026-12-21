import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Globe,
  Palette,
  RotateCcw,
  Sliders,
  Sparkles,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  AI_PROVIDER_PRESETS,
  AIProviderPreset,
  AppSettings,
  DEFAULT_SETTINGS,
  ProxyTestResult,
  testProxyConnectivity,
} from '../types/settings';
import { testAIConnection } from '../services/aiAnalysisService';
import { testJevConnection } from '../services/jevService';
import { ServerKeyStatus } from '../services/authService';

export type SettingsTab = 'appearance' | 'chart' | 'network' | 'ai';

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  settings: AppSettings;
  serverKeys: ServerKeyStatus | null;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onReset: () => void;
  onClose: () => void;
}

const PROXY_PRESETS = [
  { label: 'Clash (7890)', url: 'http://127.0.0.1:7890' },
  { label: 'Clash Verge (7897)', url: 'http://127.0.0.1:7897' },
  { label: 'V2RayN (10809)', url: 'http://127.0.0.1:10809' },
];

const REFRESH_OPTIONS = [
  { label: '5 秒', value: 5 },
  { label: '10 秒', value: 10 },
  { label: '15 秒', value: 15 },
  { label: '30 秒', value: 30 },
  { label: '仅手动', value: 0 },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab = 'appearance',
  settings,
  serverKeys,
  onUpdate,
  onReset,
  onClose,
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ProxyTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiTestMsg, setAiTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [jevTesting, setJevTesting] = useState(false);
  const [jevTestMsg, setJevTestMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setTestResult(null);
      setTestError(null);
      setAiTestMsg(null);
      setJevTestMsg(null);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleTestProxy = async () => {
    setTesting(true);
    setTestResult(null);
    setTestError(null);
    try {
      const res = await testProxyConnectivity(settings.proxyEnabled, settings.proxyUrl);
      setTestResult(res);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : '测试失败');
    } finally {
      setTesting(false);
    }
  };

  const handleSelectAIPreset = (presetId: AIProviderPreset) => {
    const meta = AI_PROVIDER_PRESETS[presetId];
    setAiTestMsg(null);
    onUpdate({
      aiProvider: presetId,
      aiBaseUrl: meta.defaultBaseUrl,
      aiModel: meta.defaultModel,
    });
  };

  const handleTestAI = async () => {
    setAiTesting(true);
    setAiTestMsg(null);
    try {
      const res = await testAIConnection(settings);
      setAiTestMsg({ ok: true, text: `连通成功 · 模型 ${res.model} (${res.ms}ms)` });
    } catch (err) {
      setAiTestMsg({ ok: false, text: err instanceof Error ? err.message : 'AI 接口连接失败' });
    } finally {
      setAiTesting(false);
    }
  };

  const handleTestJev = async () => {
    setJevTesting(true);
    setJevTestMsg(null);
    try {
      const res = await testJevConnection(settings);
      setJevTestMsg({
        ok: true,
        text: `Jev 连通成功 · ${res.model} (${res.ms}ms · 利好置信 ${(res.prob * 100).toFixed(0)}%)`,
      });
    } catch (err) {
      setJevTestMsg({ ok: false, text: err instanceof Error ? err.message : 'Jev 连接失败' });
    } finally {
      setJevTesting(false);
    }
  };

  return (
    <div className="tv-modal-backdrop" onMouseDown={onClose}>
      <div className="tv-settings-modal" onMouseDown={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="tv-settings-header">
          <span className="tv-settings-title">终端设置</span>
          <button className="tv-btn tv-btn-icon" onClick={onClose} title="关闭 (Esc)">
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="tv-settings-body">
          {/* Left Navigation */}
          <nav className="tv-settings-nav">
            <button
              className={`tv-settings-nav-item ${tab === 'appearance' ? 'active' : ''}`}
              onClick={() => setTab('appearance')}
            >
              <Palette size={15} />
              <span>外观与配色</span>
            </button>
            <button
              className={`tv-settings-nav-item ${tab === 'chart' ? 'active' : ''}`}
              onClick={() => setTab('chart')}
            >
              <Sliders size={15} />
              <span>图表行为</span>
            </button>
            <button
              className={`tv-settings-nav-item ${tab === 'network' ? 'active' : ''}`}
              onClick={() => setTab('network')}
            >
              <Globe size={15} />
              <span>行情与代理</span>
            </button>
            <button
              className={`tv-settings-nav-item ${tab === 'ai' ? 'active' : ''}`}
              onClick={() => setTab('ai')}
            >
              <Sparkles size={15} />
              <span>AI 分析引擎</span>
            </button>
          </nav>

          {/* Right Content */}
          <div className="tv-settings-content">
            {tab === 'appearance' && (
              <div className="tv-settings-section">
                <div className="tv-setting-block">
                  <div className="tv-setting-label">涨跌颜色方案</div>
                  <div className="tv-setting-desc">
                    切换 K 线、成交量柱、涨跌幅标签及测距工具的红绿配色习惯
                  </div>

                  <div className="tv-scheme-grid">
                    <button
                      className={`tv-scheme-card ${
                        settings.colorScheme === 'green-up' ? 'active' : ''
                      }`}
                      onClick={() => onUpdate({ colorScheme: 'green-up' })}
                    >
                      <div className="tv-scheme-preview">
                        <span className="tv-mini-candle" style={{ background: '#26a69a', height: 22 }} />
                        <span className="tv-mini-candle" style={{ background: '#26a69a', height: 28 }} />
                        <span className="tv-mini-candle" style={{ background: '#ef5350', height: 18 }} />
                        <span className="tv-mini-candle" style={{ background: '#26a69a', height: 26 }} />
                      </div>
                      <div className="tv-scheme-name">绿涨红跌</div>
                      <div className="tv-scheme-sub">国际 / 美股 / 加密货币惯例</div>
                    </button>

                    <button
                      className={`tv-scheme-card ${
                        settings.colorScheme === 'red-up' ? 'active' : ''
                      }`}
                      onClick={() => onUpdate({ colorScheme: 'red-up' })}
                    >
                      <div className="tv-scheme-preview">
                        <span className="tv-mini-candle" style={{ background: '#ef5350', height: 22 }} />
                        <span className="tv-mini-candle" style={{ background: '#ef5350', height: 28 }} />
                        <span className="tv-mini-candle" style={{ background: '#26a69a', height: 18 }} />
                        <span className="tv-mini-candle" style={{ background: '#ef5350', height: 26 }} />
                      </div>
                      <div className="tv-scheme-name">红涨绿跌</div>
                      <div className="tv-scheme-sub">A 股 / 国内看盘习惯</div>
                    </button>
                  </div>
                </div>

                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">界面主题</div>
                    <div className="tv-setting-desc">切换深色专业看盘或浅色明亮主题</div>
                  </div>
                  <div className="tv-seg-group">
                    <button
                      className={`tv-seg-btn ${settings.theme === 'dark' ? 'active' : ''}`}
                      onClick={() => onUpdate({ theme: 'dark' })}
                    >
                      深色
                    </button>
                    <button
                      className={`tv-seg-btn ${settings.theme === 'light' ? 'active' : ''}`}
                      onClick={() => onUpdate({ theme: 'light' })}
                    >
                      浅色
                    </button>
                  </div>
                </div>
              </div>
            )}

            {tab === 'chart' && (
              <div className="tv-settings-section">
                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">背景网格线</div>
                    <div className="tv-setting-desc">在 K 线图背景中显示横纵坐标网格</div>
                  </div>
                  <button
                    role="switch"
                    aria-checked={settings.showGrid}
                    className={`tv-switch ${settings.showGrid ? 'on' : ''}`}
                    onClick={() => onUpdate({ showGrid: !settings.showGrid })}
                  >
                    <span className="tv-switch-thumb" />
                  </button>
                </div>

                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">最新价水平虚线</div>
                    <div className="tv-setting-desc">在图表上延伸当前最新成交价的参考线</div>
                  </div>
                  <button
                    role="switch"
                    aria-checked={settings.showPriceLine}
                    className={`tv-switch ${settings.showPriceLine ? 'on' : ''}`}
                    onClick={() => onUpdate({ showPriceLine: !settings.showPriceLine })}
                  >
                    <span className="tv-switch-thumb" />
                  </button>
                </div>

                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">十字光标自动吸附 K 线</div>
                    <div className="tv-setting-desc">移动光标时水平线自动贴合对应 K 线的收盘价</div>
                  </div>
                  <button
                    role="switch"
                    aria-checked={settings.crosshairMagnet}
                    className={`tv-switch ${settings.crosshairMagnet ? 'on' : ''}`}
                    onClick={() => onUpdate({ crosshairMagnet: !settings.crosshairMagnet })}
                  >
                    <span className="tv-switch-thumb" />
                  </button>
                </div>
              </div>
            )}

            {tab === 'network' && (
              <div className="tv-settings-section">
                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">启用 HTTP 代理</div>
                    <div className="tv-setting-desc">
                      开启后，美股与加密货币 REST 请求将经本地 HTTP 代理转发（适合访问 Yahoo / Binance）
                    </div>
                  </div>
                  <button
                    role="switch"
                    aria-checked={settings.proxyEnabled}
                    className={`tv-switch ${settings.proxyEnabled ? 'on' : ''}`}
                    onClick={() => onUpdate({ proxyEnabled: !settings.proxyEnabled })}
                  >
                    <span className="tv-switch-thumb" />
                  </button>
                </div>

                <div className="tv-setting-block">
                  <div className="tv-setting-label">代理服务器地址</div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                    <input
                      className="tv-input"
                      value={settings.proxyUrl}
                      onChange={(e) => onUpdate({ proxyUrl: e.target.value })}
                      placeholder="例如：http://127.0.0.1:7890"
                    />
                    <button
                      className="tv-btn active"
                      style={{ height: 32, padding: '0 12px' }}
                      disabled={testing}
                      onClick={handleTestProxy}
                    >
                      {testing ? '测试中...' : '测试连通性'}
                    </button>
                  </div>

                  <div className="tv-preset-row">
                    <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>常用端口：</span>
                    {PROXY_PRESETS.map((p) => (
                      <button
                        key={p.url}
                        className="tv-preset-chip"
                        onClick={() => onUpdate({ proxyUrl: p.url, proxyEnabled: true })}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  {testError && (
                    <div className="tv-probe-box error">{testError}</div>
                  )}

                  {testResult && (
                    <div className="tv-probe-box tabular-nums">
                      {(
                        [
                          { label: '新浪/腾讯美股', item: testResult.sina },
                          { label: 'Yahoo Finance', item: testResult.yahoo },
                          { label: 'Binance 币安', item: testResult.binance },
                        ] as const
                      ).map(({ label, item }) => (
                        <div key={label} className="tv-probe-row">
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            {item.ok ? (
                              <CheckCircle2 size={14} style={{ color: '#26a69a' }} />
                            ) : (
                              <XCircle size={14} style={{ color: '#ef5350' }} />
                            )}
                            <span>{label}</span>
                          </span>
                          <span style={{ color: item.ok ? '#26a69a' : '#ef5350', fontSize: 11.5 }}>
                            {item.ok ? `连通 (${item.ms}ms)` : item.error ?? '失败'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">美股优先数据源</div>
                    <div className="tv-setting-desc">国内直连建议新浪/腾讯，挂代理后可选 Yahoo</div>
                  </div>
                  <div className="tv-seg-group">
                    <button
                      className={`tv-seg-btn ${settings.usProvider === 'sina' ? 'active' : ''}`}
                      onClick={() => onUpdate({ usProvider: 'sina' })}
                    >
                      新浪/腾讯
                    </button>
                    <button
                      className={`tv-seg-btn ${settings.usProvider === 'yahoo' ? 'active' : ''}`}
                      onClick={() => onUpdate({ usProvider: 'yahoo' })}
                    >
                      Yahoo
                    </button>
                  </div>
                </div>

                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">美股自动刷新频率</div>
                    <div className="tv-setting-desc">盘中定时拉取最新真实 K 线的时间间隔</div>
                  </div>
                  <div className="tv-seg-group">
                    {REFRESH_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        className={`tv-seg-btn ${
                          settings.usRefreshSeconds === opt.value ? 'active' : ''
                        }`}
                        onClick={() => onUpdate({ usRefreshSeconds: opt.value })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="tv-setting-block">
                  <div className="tv-setting-label">
                    Finnhub 美股实时 WebSocket / 新闻 Key（可选）
                    {serverKeys?.finnhub && (
                      <span className="tv-server-key-badge">✓ 服务端已托管</span>
                    )}
                  </div>
                  <div className="tv-setting-desc">
                    {serverKeys?.finnhub
                      ? '服务端已配置 FINNHUB_API_KEY（新闻采集自动生效且不暴露给浏览器）；如需开启盘中 WebSocket 也可在此单独填写'
                      : '配置免费的 finnhub.io Token 后，美股盘中将启用逐笔成交实时推送与个股新闻'}
                  </div>
                  <input
                    className="tv-input"
                    style={{ marginTop: 6 }}
                    type="password"
                    value={settings.finnhubKey}
                    onChange={(e) => onUpdate({ finnhubKey: e.target.value })}
                    placeholder={
                      serverKeys?.finnhub
                        ? '已由服务端环境变量托管（留空即使用服务端 Key）'
                        : '粘贴 Finnhub API Key（留空则使用定时轮询）'
                    }
                  />
                </div>
              </div>
            )}

            {tab === 'ai' && (
              <div className="tv-settings-section">
                {/* System 1: TypeSafe AI Jev */}
                <div className="tv-jev-settings-card">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                    <Zap size={15} style={{ color: '#f59e0b' }} />
                    <span className="tv-setting-label">
                      System 1 · Jev 极速决策引擎（TypeSafe AI）
                    </span>
                  </div>
                  <div className="tv-setting-desc" style={{ marginBottom: 10 }}>
                    70~300ms 强类型概率决策模型，专用于「目标新闻毫秒级初筛」与「自选池实时状态扫描」（自动复用代理）
                  </div>

                  <div className="tv-setting-block">
                    <div className="tv-setting-label">
                      TypeSafe AI (Jev) API Key
                      {serverKeys?.jev && (
                        <span className="tv-server-key-badge">✓ 服务端已托管</span>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                      <input
                        className="tv-input"
                        type="password"
                        value={settings.jevApiKey}
                        onChange={(e) => onUpdate({ jevApiKey: e.target.value })}
                        placeholder={
                          serverKeys?.jev
                            ? '已由服务端 TYPESAFE_API_KEY 托管（留空即可直接使用）'
                            : '粘贴 TYPESAFE_API_KEY...'
                        }
                      />
                      <button
                        className="tv-btn active"
                        style={{ height: 34, padding: '0 12px' }}
                        disabled={jevTesting}
                        onClick={handleTestJev}
                      >
                        {jevTesting ? '测试中...' : '测试 Jev'}
                      </button>
                    </div>
                    {jevTestMsg && (
                      <div
                        className={`tv-probe-box ${jevTestMsg.ok ? '' : 'error'}`}
                        style={{ color: jevTestMsg.ok ? '#26a69a' : undefined }}
                      >
                        {jevTestMsg.ok ? '✓ ' : '✕ '}
                        {jevTestMsg.text}
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: 8, marginTop: 10 }}>
                    <div className="tv-setting-block">
                      <div className="tv-setting-label" style={{ fontSize: 12 }}>Endpoint</div>
                      <input
                        className="tv-input"
                        value={settings.jevEndpoint}
                        onChange={(e) => onUpdate({ jevEndpoint: e.target.value })}
                        placeholder="https://api.typesafe.ai/v1/systemone"
                      />
                    </div>
                    <div className="tv-setting-block">
                      <div className="tv-setting-label" style={{ fontSize: 12 }}>Model</div>
                      <input
                        className="tv-input"
                        value={settings.jevModel}
                        onChange={(e) => onUpdate({ jevModel: e.target.value })}
                        placeholder="jev-latest"
                      />
                    </div>
                  </div>

                  <div className="tv-setting-row" style={{ marginTop: 10 }}>
                    <div>
                      <div className="tv-setting-label" style={{ fontSize: 12.5 }}>
                        新抓取新闻自动 Jev 毫秒初筛
                      </div>
                      <div className="tv-setting-desc">发现新目标新闻时自动打方向概率、影响分与突发概率</div>
                    </div>
                    <button
                      role="switch"
                      aria-checked={settings.jevAutoScreenNews}
                      className={`tv-switch ${settings.jevAutoScreenNews ? 'on' : ''}`}
                      onClick={() => onUpdate({ jevAutoScreenNews: !settings.jevAutoScreenNews })}
                    >
                      <span className="tv-switch-thumb" />
                    </button>
                  </div>

                  <div className="tv-setting-row" style={{ marginTop: 8 }}>
                    <div>
                      <div className="tv-setting-label" style={{ fontSize: 12.5 }}>
                        仅 Jev 判定高影响（≥7分）才弹窗响铃
                      </div>
                      <div className="tv-setting-desc">开启后自动屏蔽低分水文告警，只推送重大突发消息</div>
                    </div>
                    <button
                      role="switch"
                      aria-checked={settings.jevHighImpactOnlyAlert}
                      className={`tv-switch ${settings.jevHighImpactOnlyAlert ? 'on' : ''}`}
                      onClick={() =>
                        onUpdate({ jevHighImpactOnlyAlert: !settings.jevHighImpactOnlyAlert })
                      }
                    >
                      <span className="tv-switch-thumb" />
                    </button>
                  </div>
                </div>

                {/* System 2: DeepSeek / Gemini / OpenAI GPT */}
                <div className="tv-setting-block">
                  <div className="tv-setting-label">
                    System 2 · 深度分析大模型（盘面简报 & 新闻深度解读）
                  </div>
                  <div className="tv-setting-desc">
                    已预留 DeepSeek、Gemini、OpenAI GPT 及自定义/Ollama，自动复用代理设置
                  </div>

                  <div className="tv-scheme-grid">
                    {(Object.keys(AI_PROVIDER_PRESETS) as AIProviderPreset[]).map((pid) => {
                      const meta = AI_PROVIDER_PRESETS[pid];
                      return (
                        <button
                          key={pid}
                          className={`tv-scheme-card ${settings.aiProvider === pid ? 'active' : ''}`}
                          onClick={() => handleSelectAIPreset(pid)}
                        >
                          <div className="tv-scheme-name">{meta.name}</div>
                          <div className="tv-scheme-sub">{meta.tagline}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="tv-setting-block">
                  <div className="tv-setting-label">
                    API Key
                    {serverKeys?.ai && (
                      <span className="tv-server-key-badge">✓ 服务端已托管</span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                    <input
                      className="tv-input"
                      type="password"
                      value={settings.aiApiKey}
                      onChange={(e) => onUpdate({ aiApiKey: e.target.value })}
                      placeholder={
                        serverKeys?.ai
                          ? '已由服务端 AI_API_KEY 托管（留空即使用服务端 Key，不暴露给浏览器）'
                          : `粘贴 ${AI_PROVIDER_PRESETS[settings.aiProvider].name} API Key...`
                      }
                    />
                    <button
                      className="tv-btn active"
                      style={{ height: 32, padding: '0 12px' }}
                      disabled={aiTesting}
                      onClick={handleTestAI}
                    >
                      {aiTesting ? '测试中...' : '测试接口'}
                    </button>
                  </div>
                  {AI_PROVIDER_PRESETS[settings.aiProvider].needsProxyHint && (
                    <div className="tv-setting-desc" style={{ marginTop: 4 }}>
                      提示：{AI_PROVIDER_PRESETS[settings.aiProvider].needsProxyHint}
                    </div>
                  )}
                  {aiTestMsg && (
                    <div
                      className={`tv-probe-box ${aiTestMsg.ok ? '' : 'error'}`}
                      style={{ color: aiTestMsg.ok ? '#26a69a' : undefined }}
                    >
                      {aiTestMsg.ok ? '✓ ' : '✕ '}
                      {aiTestMsg.text}
                    </div>
                  )}
                </div>

                <div className="tv-setting-block">
                  <div className="tv-setting-label">模型名称（Model）</div>
                  <input
                    className="tv-input"
                    style={{ marginTop: 4 }}
                    value={settings.aiModel}
                    onChange={(e) => onUpdate({ aiModel: e.target.value })}
                    placeholder="例如 deepseek-chat / gemini-2.5-flash / gpt-4o-mini"
                  />
                  <div className="tv-preset-row">
                    <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>推荐模型：</span>
                    {AI_PROVIDER_PRESETS[settings.aiProvider].models.map((m) => (
                      <button
                        key={m}
                        className="tv-preset-chip"
                        onClick={() => onUpdate({ aiModel: m })}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="tv-setting-block">
                  <div className="tv-setting-label">API Base URL</div>
                  <input
                    className="tv-input"
                    style={{ marginTop: 4 }}
                    value={settings.aiBaseUrl}
                    onChange={(e) => onUpdate({ aiBaseUrl: e.target.value })}
                    placeholder="https://api.deepseek.com/v1"
                  />
                </div>

                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">新抓取目标新闻自动 AI 评分</div>
                    <div className="tv-setting-desc">
                      后台监控发现突发新闻时自动调用 AI 生成中文摘要与 1-10 影响分
                    </div>
                  </div>
                  <button
                    role="switch"
                    aria-checked={settings.aiAutoAnalyzeNews}
                    className={`tv-switch ${settings.aiAutoAnalyzeNews ? 'on' : ''}`}
                    onClick={() => onUpdate({ aiAutoAnalyzeNews: !settings.aiAutoAnalyzeNews })}
                  >
                    <span className="tv-switch-thumb" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="tv-settings-footer">
          <button
            className="tv-btn"
            style={{ color: 'var(--text-secondary)' }}
            onClick={() => {
              onReset();
              setTestResult(null);
              setTestError(null);
            }}
            disabled={JSON.stringify(settings) === JSON.stringify(DEFAULT_SETTINGS)}
          >
            <RotateCcw size={13} />
            <span>恢复默认</span>
          </button>
          <button className="tv-btn tv-btn-primary" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
