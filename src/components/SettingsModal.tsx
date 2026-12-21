import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Globe,
  Palette,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  AI_PROVIDER_PRESETS,
  AI_TIERS,
  AIProtocol,
  AIProviderPreset,
  AppSettings,
  DEFAULT_SETTINGS,
  ProxyTestResult,
  testProxyConnectivity,
} from '../types/settings';
import { fetchAvailableAIModels, testAIConnection } from '../services/aiAnalysisService';
import { testJevConnection } from '../services/jevService';
import {
  GoogleUser,
  SecretFieldName,
  UserVaultSecretStatus,
} from '../services/authService';

export type SettingsTab = 'appearance' | 'chart' | 'network' | 'ai';

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  user: GoogleUser | null;
  settings: AppSettings;
  secretStatus: UserVaultSecretStatus;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onSaveSecret: (field: SecretFieldName, value: string) => Promise<void>;
  onDeleteSecret: (field: SecretFieldName) => Promise<void>;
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
  user,
  settings,
  secretStatus,
  onUpdate,
  onSaveSecret,
  onDeleteSecret,
  onReset,
  onClose,
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ProxyTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiTestMsg, setAiTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [activeModelSlot, setActiveModelSlot] = useState<
    'aiModelFast' | 'aiModelStandard' | 'aiModelDeep' | 'aiModelFlagship' | 'aiModelTranslator'
  >('aiModelStandard');
  const [slotTestStatus, setSlotTestStatus] = useState<
    Record<string, { testing?: boolean; ok?: boolean; text?: string }>
  >({});
  const [jevTesting, setJevTesting] = useState(false);
  const [jevTestMsg, setJevTestMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Local draft inputs for secrets (cleared immediately after encrypted save to server!)
  const [drafts, setDrafts] = useState<Record<SecretFieldName, string>>({
    finnhubKey: '',
    aiApiKey: '',
    jevApiKey: '',
    proxyUrl: '',
  });
  const [savingField, setSavingField] = useState<SecretFieldName | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setTestResult(null);
      setTestError(null);
      setAiTestMsg(null);
      setFetchedModels([]);
      setSlotTestStatus({});
      setJevTestMsg(null);
      setSavedNotice(null);
      setSaveError(null);
      setDrafts({ finnhubKey: '', aiApiKey: '', jevApiKey: '', proxyUrl: '' });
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

  const commitSecret = async (field: SecretFieldName, explicitVal?: string) => {
    const val = (explicitVal ?? drafts[field]).trim();
    if (!val) return;
    setSavingField(field);
    setSavedNotice(null);
    setSaveError(null);
    try {
      await onSaveSecret(field, val);
      setDrafts((prev) => ({ ...prev, [field]: '' }));
      setSavedNotice('已使用 AES-256-GCM 加密保存至你的 Google 账号');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : '保存密钥失败，请检查服务端数据目录权限');
    } finally {
      setSavingField(null);
    }
  };

  const clearSecret = async (field: SecretFieldName) => {
    setSavingField(field);
    setSavedNotice(null);
    setSaveError(null);
    try {
      await onDeleteSecret(field);
      setSavedNotice('已从你的账号密钥库移除');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : '清除密钥失败');
    } finally {
      setSavingField(null);
    }
  };

  const handleDoneAndAutoSave = async () => {
    const pendingEntries = (Object.entries(drafts) as Array<[SecretFieldName, string]>).filter(
      ([, v]) => Boolean(v.trim())
    );
    if (pendingEntries.length === 0) {
      onClose();
      return;
    }
    setSaveError(null);
    for (const [field, val] of pendingEntries) {
      setSavingField(field);
      try {
        await onSaveSecret(field, val.trim());
        setDrafts((prev) => ({ ...prev, [field]: '' }));
      } catch (err) {
        setSaveError(err instanceof Error ? err.message : '自动保存密钥失败');
        setSavingField(null);
        return;
      }
    }
    setSavingField(null);
    onClose();
  };

  const handleTestProxy = async () => {
    setTesting(true);
    setTestResult(null);
    setTestError(null);
    try {
      const res = await testProxyConnectivity(settings.proxyEnabled, drafts.proxyUrl.trim());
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
    setFetchedModels([]);
    setSlotTestStatus({});
    onUpdate({
      aiProvider: presetId,
      aiProtocol: 'auto',
      aiBaseUrl: meta.defaultBaseUrl,
      aiModel: meta.tierDefaults.aiModelStandard,
      ...meta.tierDefaults,
    });
  };

  const handleTestModelSlot = async (slotKey: string, modelName: string) => {
    const targetModel = modelName.trim();
    if (!targetModel) return;
    setSlotTestStatus((prev) => ({ ...prev, [slotKey]: { testing: true } }));
    try {
      const res = await testAIConnection({
        aiBaseUrl: settings.aiBaseUrl,
        aiModel: targetModel,
        aiApiKey: drafts.aiApiKey.trim(),
        aiProtocol: settings.aiProtocol,
      });
      setSlotTestStatus((prev) => ({
        ...prev,
        [slotKey]: { testing: false, ok: true, text: `✓ ${res.ms}ms` },
      }));
    } catch (err) {
      setSlotTestStatus((prev) => ({
        ...prev,
        [slotKey]: {
          testing: false,
          ok: false,
          text: err instanceof Error ? err.message : '测试失败',
        },
      }));
    }
  };

  const handleFetchModels = async () => {
    setFetchingModels(true);
    setAiTestMsg(null);
    try {
      const list = await fetchAvailableAIModels({
        aiBaseUrl: settings.aiBaseUrl,
        aiApiKey: drafts.aiApiKey.trim(),
      });
      setFetchedModels(list.slice(0, 24));
      if (list.length === 0) {
        setAiTestMsg({ ok: false, text: '该接口未返回可用模型列表，请手动填写模型名' });
      }
    } catch (err) {
      setAiTestMsg({ ok: false, text: err instanceof Error ? err.message : '拉取模型列表失败' });
    } finally {
      setFetchingModels(false);
    }
  };

  const handleTestAI = async () => {
    setAiTesting(true);
    setAiTestMsg(null);
    try {
      const res = await testAIConnection({
        aiBaseUrl: settings.aiBaseUrl,
        aiModel: settings.aiModelStandard || settings.aiModel,
        aiApiKey: drafts.aiApiKey.trim(),
        aiProtocol: settings.aiProtocol,
      });
      setAiTestMsg({ ok: true, text: `连通成功 · L2 模型 ${res.model} (${res.ms}ms)` });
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
      const res = await testJevConnection({
        jevEndpoint: settings.jevEndpoint,
        jevModel: settings.jevModel,
        jevApiKey: drafts.jevApiKey.trim(),
      });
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
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span className="tv-settings-title">终端设置</span>
            {user && (
              <span style={{ fontSize: 11.5, color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <ShieldCheck size={12} style={{ color: 'var(--up)' }} />
                <span>当前账号：{user.email}（密钥独立加密保存，跨设备同步）</span>
              </span>
            )}
          </div>
          <button className="tv-btn tv-btn-icon" onClick={onClose} title="关闭 (Esc)">
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="tv-settings-body">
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

          <div className="tv-settings-content">
            {saveError && (
              <div className="tv-probe-box error" style={{ marginTop: 0, marginBottom: 12 }}>
                ✕ {saveError}
              </div>
            )}

            {savedNotice && (
              <div
                className="tv-probe-box"
                style={{ marginTop: 0, marginBottom: 12, color: '#26a69a', borderColor: 'rgba(38,166,154,0.35)' }}
              >
                ✓ {savedNotice}
              </div>
            )}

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
                    <div className="tv-setting-label">启用个人 HTTP 代理</div>
                    <div className="tv-setting-desc">
                      仅对你当前 Google 账号的请求生效，不影响其他账号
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
                  <div className="tv-setting-label">
                    代理服务器地址
                    {secretStatus.proxyUrl.configured && (
                      <span className="tv-server-key-badge">
                        ✓ 已加密保存 ({secretStatus.proxyUrl.masked})
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                    <input
                      className="tv-input"
                      value={drafts.proxyUrl}
                      onChange={(e) => setDrafts((p) => ({ ...p, proxyUrl: e.target.value }))}
                      placeholder={
                        secretStatus.proxyUrl.configured
                          ? '输入新代理地址以覆盖，或直接点测试'
                          : '例如：http://127.0.0.1:7890'
                      }
                    />
                    <button
                      className="tv-btn tv-btn-primary"
                      style={{ height: 32, padding: '0 12px' }}
                      disabled={!drafts.proxyUrl.trim() || savingField === 'proxyUrl'}
                      onClick={() => commitSecret('proxyUrl')}
                    >
                      保存
                    </button>
                    {secretStatus.proxyUrl.configured && (
                      <button
                        className="tv-btn tv-btn-icon"
                        style={{ height: 32, width: 32 }}
                        onClick={() => clearSecret('proxyUrl')}
                        title="清除已保存代理地址"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                    <button
                      className="tv-btn active"
                      style={{ height: 32, padding: '0 10px' }}
                      disabled={testing}
                      onClick={handleTestProxy}
                    >
                      {testing ? '测试中' : '测试'}
                    </button>
                  </div>

                  <div className="tv-preset-row">
                    <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>常用端口：</span>
                    {PROXY_PRESETS.map((p) => (
                      <button
                        key={p.url}
                        className="tv-preset-chip"
                        onClick={() => {
                          onUpdate({ proxyEnabled: true });
                          commitSecret('proxyUrl', p.url);
                        }}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  {testError && <div className="tv-probe-box error">{testError}</div>}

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
                    Finnhub 新闻 API Key（按账号加密存储）
                    {secretStatus.finnhubKey.configured && (
                      <span className="tv-server-key-badge">
                        ✓ 已保存 ({secretStatus.finnhubKey.masked})
                      </span>
                    )}
                  </div>
                  <div className="tv-setting-desc">
                    仅保存在你当前 Google 账号的加密密钥库中，用于后端采集美股/加密货币精准新闻，浏览器 F12 不可见
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                    <input
                      className="tv-input"
                      type="password"
                      value={drafts.finnhubKey}
                      onChange={(e) => setDrafts((p) => ({ ...p, finnhubKey: e.target.value }))}
                      placeholder={
                        secretStatus.finnhubKey.configured
                          ? '已加密保存（输入新 Key 点击保存可覆盖）'
                          : '粘贴你的 Finnhub API Key...'
                      }
                    />
                    <button
                      className="tv-btn tv-btn-primary"
                      style={{ height: 32, padding: '0 12px' }}
                      disabled={!drafts.finnhubKey.trim() || savingField === 'finnhubKey'}
                      onClick={() => commitSecret('finnhubKey')}
                    >
                      保存
                    </button>
                    {secretStatus.finnhubKey.configured && (
                      <button
                        className="tv-btn tv-btn-icon"
                        style={{ height: 32, width: 32 }}
                        onClick={() => clearSecret('finnhubKey')}
                        title="清除已保存 Finnhub Key"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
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
                    70~300ms 强类型概率决策模型，专用于「目标新闻毫秒级初筛」与「自选池实时状态扫描」
                  </div>

                  <div className="tv-setting-block">
                    <div className="tv-setting-label">
                      TypeSafe AI (Jev) API Key
                      {secretStatus.jevApiKey.configured && (
                        <span className="tv-server-key-badge">
                          ✓ 已保存 ({secretStatus.jevApiKey.masked})
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                      <input
                        className="tv-input"
                        type="password"
                        value={drafts.jevApiKey}
                        onChange={(e) => setDrafts((p) => ({ ...p, jevApiKey: e.target.value }))}
                        placeholder={
                          secretStatus.jevApiKey.configured
                            ? '已加密保存（输入新 Key 点击保存可覆盖）'
                            : '粘贴 TYPESAFE_API_KEY...'
                        }
                      />
                      <button
                        className="tv-btn tv-btn-primary"
                        style={{ height: 32, padding: '0 12px' }}
                        disabled={!drafts.jevApiKey.trim() || savingField === 'jevApiKey'}
                        onClick={() => commitSecret('jevApiKey')}
                      >
                        保存
                      </button>
                      {secretStatus.jevApiKey.configured && (
                        <button
                          className="tv-btn tv-btn-icon"
                          style={{ height: 32, width: 32 }}
                          onClick={() => clearSecret('jevApiKey')}
                          title="清除 Jev Key"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                      <button
                        className="tv-btn active"
                        style={{ height: 32, padding: '0 10px' }}
                        disabled={jevTesting}
                        onClick={handleTestJev}
                      >
                        {jevTesting ? '测试中' : '测试'}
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
                    已预留 DeepSeek、Gemini、OpenAI GPT 及自定义/Ollama，Key 仅归属你当前 Google 账号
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
                    {secretStatus.aiApiKey.configured && (
                      <span className="tv-server-key-badge">
                        ✓ 已保存 ({secretStatus.aiApiKey.masked})
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                    <input
                      className="tv-input"
                      type="password"
                      value={drafts.aiApiKey}
                      onChange={(e) => setDrafts((p) => ({ ...p, aiApiKey: e.target.value }))}
                      placeholder={
                        secretStatus.aiApiKey.configured
                          ? '已加密保存（输入新 Key 点击保存可覆盖）'
                          : `粘贴 ${AI_PROVIDER_PRESETS[settings.aiProvider].name} API Key...`
                      }
                    />
                    <button
                      className="tv-btn tv-btn-primary"
                      style={{ height: 32, padding: '0 12px' }}
                      disabled={!drafts.aiApiKey.trim() || savingField === 'aiApiKey'}
                      onClick={() => commitSecret('aiApiKey')}
                    >
                      保存
                    </button>
                    {secretStatus.aiApiKey.configured && (
                      <button
                        className="tv-btn tv-btn-icon"
                        style={{ height: 32, width: 32 }}
                        onClick={() => clearSecret('aiApiKey')}
                        title="清除已保存 AI Key"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                    <button
                      className="tv-btn active"
                      style={{ height: 32, padding: '0 10px' }}
                      disabled={aiTesting}
                      onClick={handleTestAI}
                    >
                      {aiTesting ? '测试中' : '测试'}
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
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <div>
                      <div className="tv-setting-label">4 级任务模型分层 + 独立翻译模型</div>
                      <div className="tv-setting-desc">
                        先点选下方任意输入框，再点「拉取模型」里的标签即可一键填入对应档位
                      </div>
                    </div>
                    <button
                      className="tv-btn active"
                      style={{ height: 30, padding: '0 10px', flexShrink: 0 }}
                      disabled={fetchingModels}
                      onClick={handleFetchModels}
                      title="从当前 API 实时拉取你的 Key 可用的对话模型"
                    >
                      {fetchingModels ? '拉取中...' : '拉取可用模型'}
                    </button>
                  </div>

                  <div className="tv-tier-config-grid">
                    {AI_TIERS.map((tier) => {
                      const val = settings[tier.settingKey];
                      const isFocused = activeModelSlot === tier.settingKey;
                      const st = slotTestStatus[tier.settingKey];
                      return (
                        <div
                          key={tier.id}
                          className={`tv-tier-slot ${isFocused ? 'focused' : ''}`}
                          onClick={() => setActiveModelSlot(tier.settingKey)}
                        >
                          <div className="tv-tier-slot-head">
                            <span className="tv-tier-slot-badge">{tier.shortLabel}</span>
                            <span className="tv-tier-slot-desc">{tier.desc}</span>
                          </div>
                          <div style={{ display: 'flex', gap: 6, marginTop: 5 }}>
                            <input
                              className="tv-input"
                              style={{ height: 30 }}
                              value={val}
                              onFocus={() => setActiveModelSlot(tier.settingKey)}
                              onChange={(e) => {
                                const nextVal = e.target.value;
                                onUpdate(
                                  tier.settingKey === 'aiModelStandard'
                                    ? { aiModelStandard: nextVal, aiModel: nextVal }
                                    : { [tier.settingKey]: nextVal }
                                );
                              }}
                            />
                            <button
                              className="tv-btn active"
                              style={{ height: 30, padding: '0 10px', fontSize: 11.5 }}
                              disabled={Boolean(st?.testing) || !val.trim()}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleTestModelSlot(tier.settingKey, val);
                              }}
                            >
                              {st?.testing ? '测中' : '测试'}
                            </button>
                          </div>
                          {st?.text && (
                            <div
                              style={{
                                marginTop: 4,
                                fontSize: 11,
                                color: st.ok ? '#26a69a' : '#ef5350',
                                wordBreak: 'break-word',
                              }}
                            >
                              {st.text}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    <div
                      className={`tv-tier-slot translator ${
                        activeModelSlot === 'aiModelTranslator' ? 'focused' : ''
                      }`}
                      onClick={() => setActiveModelSlot('aiModelTranslator')}
                    >
                      <div className="tv-tier-slot-head">
                        <span className="tv-tier-slot-badge translator">🌐 翻译模型</span>
                        <span className="tv-tier-slot-desc">
                          专职将英文推理结果精准译为中文财经术语（推荐便宜快速的轻量档）
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: 6, marginTop: 5 }}>
                        <input
                          className="tv-input"
                          style={{ height: 30 }}
                          value={settings.aiModelTranslator}
                          onFocus={() => setActiveModelSlot('aiModelTranslator')}
                          onChange={(e) => onUpdate({ aiModelTranslator: e.target.value })}
                        />
                        <button
                          className="tv-btn active"
                          style={{ height: 30, padding: '0 10px', fontSize: 11.5 }}
                          disabled={
                            Boolean(slotTestStatus.aiModelTranslator?.testing) ||
                            !settings.aiModelTranslator.trim()
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            handleTestModelSlot('aiModelTranslator', settings.aiModelTranslator);
                          }}
                        >
                          {slotTestStatus.aiModelTranslator?.testing ? '测中' : '测试'}
                        </button>
                      </div>
                      {slotTestStatus.aiModelTranslator?.text && (
                        <div
                          style={{
                            marginTop: 4,
                            fontSize: 11,
                            color: slotTestStatus.aiModelTranslator.ok ? '#26a69a' : '#ef5350',
                            wordBreak: 'break-word',
                          }}
                        >
                          {slotTestStatus.aiModelTranslator.text}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="tv-preset-row" style={{ marginTop: 8 }}>
                    <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                      {fetchedModels.length > 0 ? '点选填入当前选中档位：' : '推荐模型（点选填入）：'}
                    </span>
                    {(fetchedModels.length > 0
                      ? fetchedModels
                      : AI_PROVIDER_PRESETS[settings.aiProvider].models
                    ).map((m) => (
                      <button
                        key={m}
                        className="tv-preset-chip"
                        onClick={() =>
                          onUpdate(
                            activeModelSlot === 'aiModelStandard'
                              ? { aiModelStandard: m, aiModel: m }
                              : { [activeModelSlot]: m }
                          )
                        }
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">默认使用英语进行推理</div>
                    <div className="tv-setting-desc">
                      以华尔街英文金融语境执行 K 线与财报推理，显著提升美股与加密分析准确度
                    </div>
                  </div>
                  <button
                    role="switch"
                    aria-checked={settings.aiReasoningInEnglish}
                    className={`tv-switch ${settings.aiReasoningInEnglish ? 'on' : ''}`}
                    onClick={() =>
                      onUpdate({ aiReasoningInEnglish: !settings.aiReasoningInEnglish })
                    }
                  >
                    <span className="tv-switch-thumb" />
                  </button>
                </div>

                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">启用独立翻译 AI 转为中文</div>
                    <div className="tv-setting-desc">
                      英文推理完成后自动交给「翻译模型」输出专业中文，同时保留英文原版可折叠核对
                    </div>
                  </div>
                  <button
                    role="switch"
                    aria-checked={settings.aiTranslateToZh}
                    className={`tv-switch ${settings.aiTranslateToZh ? 'on' : ''}`}
                    onClick={() => onUpdate({ aiTranslateToZh: !settings.aiTranslateToZh })}
                  >
                    <span className="tv-switch-thumb" />
                  </button>
                </div>

                <div className="tv-setting-block">
                  <div className="tv-setting-label">API Base URL（支持 OpenAI / sub2api / Claude / Gemini）</div>
                  <input
                    className="tv-input"
                    style={{ marginTop: 4 }}
                    value={settings.aiBaseUrl}
                    onChange={(e) => onUpdate({ aiBaseUrl: e.target.value })}
                    placeholder="https://your-sub2api.example.com/v1 或 https://api.openai.com/v1"
                  />
                </div>

                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">接口兼容协议（sub2api 选「自动」即可）</div>
                    <div className="tv-setting-desc">
                      自动模式支持 Chat Completions、OpenAI Responses (含 SSE 流) 及 Claude Messages 自动回退
                    </div>
                  </div>
                  <div className="tv-seg-group">
                    {(
                      [
                        { id: 'auto', label: '自动' },
                        { id: 'openai-chat', label: 'Chat' },
                        { id: 'openai-responses', label: 'Responses' },
                        { id: 'anthropic', label: 'Claude' },
                      ] as Array<{ id: AIProtocol; label: string }>
                    ).map((p) => (
                      <button
                        key={p.id}
                        className={`tv-seg-btn ${settings.aiProtocol === p.id ? 'active' : ''}`}
                        onClick={() => onUpdate({ aiProtocol: p.id })}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">新抓取目标新闻自动 L1 极速评分</div>
                    <div className="tv-setting-desc">
                      后台监控发现突发新闻时自动用 L1 极速模型英文评估并翻译摘要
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

        <div className="tv-settings-footer">
          <button
            className="tv-btn"
            style={{ color: 'var(--text-secondary)' }}
            onClick={() => {
              onReset();
              setTestResult(null);
              setTestError(null);
              setAiTestMsg(null);
              setJevTestMsg(null);
            }}
            disabled={JSON.stringify(settings) === JSON.stringify(DEFAULT_SETTINGS)}
          >
            <RotateCcw size={13} />
            <span>恢复偏好默认</span>
          </button>
          <button
            className="tv-btn tv-btn-primary"
            disabled={savingField !== null}
            onClick={handleDoneAndAutoSave}
          >
            {savingField ? '保存中...' : '完成'}
          </button>
        </div>
      </div>
    </div>
  );
};
