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
  AI_PROVIDER_IDS,
  AI_PROVIDER_PRESETS,
  AI_PROVIDER_SECRET_MAP,
  AI_TIERS,
  AIModuleId,
  AIProtocol,
  AIProviderPreset,
  AppSettings,
  DEFAULT_SETTINGS,
  getDefaultModelForProviderModule,
  isProviderKeyConfigured,
  ProxyTestResult,
  resolveAIModuleEndpoint,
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

const EMPTY_DRAFTS: Record<SecretFieldName, string> = {
  finnhubKey: '',
  aiApiKey: '',
  aiKeyOpenai: '',
  aiKeySub2api: '',
  aiKeyGemini: '',
  aiKeyDeepseek: '',
  aiKeyCustom: '',
  jevApiKey: '',
  proxyUrl: '',
};

const MODULE_META_LIST: Array<{
  id: AIModuleId;
  badge: string;
  desc: string;
  isTranslator?: boolean;
}> = [
  ...AI_TIERS.map((t) => ({ id: t.id as AIModuleId, badge: t.shortLabel, desc: t.desc })),
  {
    id: 'translator',
    badge: '🌐 翻译模型',
    desc: '专职将英文推理结果精准译为中文财经术语（推荐 DeepSeek 或轻量极速模型）',
    isTranslator: true,
  },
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
  const [editingProvider, setEditingProvider] = useState<AIProviderPreset>(
    settings.aiProvider || 'openai'
  );
  const [aiTesting, setAiTesting] = useState(false);
  const [aiTestMsg, setAiTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [fetchingModelsProvider, setFetchingModelsProvider] = useState<AIProviderPreset | null>(null);
  const [fetchedModelsByProvider, setFetchedModelsByProvider] = useState<
    Partial<Record<AIProviderPreset, string[]>>
  >({});
  const [activeModuleSlot, setActiveModuleSlot] = useState<AIModuleId>('L2');
  const [slotTestStatus, setSlotTestStatus] = useState<
    Record<string, { testing?: boolean; ok?: boolean; text?: string }>
  >({});
  const [jevTesting, setJevTesting] = useState(false);
  const [jevTestMsg, setJevTestMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Local draft inputs for secrets (cleared immediately after encrypted save to server!)
  const [drafts, setDrafts] = useState<Record<SecretFieldName, string>>({ ...EMPTY_DRAFTS });
  const [savingField, setSavingField] = useState<SecretFieldName | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setEditingProvider(settings.aiProvider || 'openai');
      setTestResult(null);
      setTestError(null);
      setAiTestMsg(null);
      setSlotTestStatus({});
      setJevTestMsg(null);
      setSavedNotice(null);
      setSaveError(null);
      setDrafts({ ...EMPTY_DRAFTS });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const getProviderChannel = (pid: AIProviderPreset) =>
    settings.aiProviders?.[pid] ?? {
      baseUrl: AI_PROVIDER_PRESETS[pid].defaultBaseUrl,
      protocol: 'auto' as AIProtocol,
    };

  const getProviderSecretStatus = (pid: AIProviderPreset) => {
    const field = AI_PROVIDER_SECRET_MAP[pid];
    const direct = secretStatus[field];
    if (direct?.configured) return direct;
    if (pid === settings.aiProvider && secretStatus.aiApiKey.configured) {
      return secretStatus.aiApiKey;
    }
    return direct ?? { configured: false, masked: '' };
  };

  const updateProviderChannel = (
    pid: AIProviderPreset,
    patch: { baseUrl?: string; protocol?: AIProtocol }
  ) => {
    const cur = getProviderChannel(pid);
    const nextChannel = { ...cur, ...patch };
    const nextProviders = {
      ...settings.aiProviders,
      [pid]: nextChannel,
    };
    const updatePatch: Partial<AppSettings> = {
      aiProviders: nextProviders,
    };
    if (pid === settings.aiProvider) {
      updatePatch.aiBaseUrl = nextChannel.baseUrl;
      updatePatch.aiProtocol = nextChannel.protocol;
    }
    onUpdate(updatePatch);
  };

  const updateModuleSlot = (
    moduleId: AIModuleId,
    patch: { provider?: AIProviderPreset; model?: string }
  ) => {
    const cur = resolveAIModuleEndpoint(settings, moduleId);
    const nextProvider = patch.provider ?? cur.provider;
    const nextModel =
      patch.model !== undefined
        ? patch.model
        : patch.provider && patch.provider !== cur.provider
        ? getDefaultModelForProviderModule(patch.provider, moduleId)
        : cur.model;

    const nextModules = {
      ...settings.aiModules,
      [moduleId]: { provider: nextProvider, model: nextModel },
    };

    const legacyMirror: Partial<AppSettings> = {};
    if (moduleId === 'L1') legacyMirror.aiModelFast = nextModel;
    else if (moduleId === 'L2') {
      legacyMirror.aiModelStandard = nextModel;
      legacyMirror.aiModel = nextModel;
    } else if (moduleId === 'L3') legacyMirror.aiModelDeep = nextModel;
    else if (moduleId === 'L4') legacyMirror.aiModelFlagship = nextModel;
    else legacyMirror.aiModelTranslator = nextModel;

    onUpdate({
      aiModules: nextModules,
      ...legacyMirror,
    });
  };

  const handleApplyProviderToAllModules = (pid: AIProviderPreset) => {
    const td = AI_PROVIDER_PRESETS[pid].tierDefaults;
    const ch = getProviderChannel(pid);
    setSlotTestStatus({});
    onUpdate({
      aiProvider: pid,
      aiBaseUrl: ch.baseUrl,
      aiProtocol: ch.protocol,
      aiModel: td.aiModelStandard,
      ...td,
      aiModules: {
        L1: { provider: pid, model: td.aiModelFast },
        L2: { provider: pid, model: td.aiModelStandard },
        L3: { provider: pid, model: td.aiModelDeep },
        L4: { provider: pid, model: td.aiModelFlagship },
        translator: { provider: pid, model: td.aiModelTranslator },
      },
    });
    setSavedNotice(`已将 L1 / L2 / L3 / L4 / 翻译 5 个模块全部切换为 ${AI_PROVIDER_PRESETS[pid].name}`);
  };

  const handleTestModuleSlot = async (moduleId: AIModuleId) => {
    const ep = resolveAIModuleEndpoint(settings, moduleId);
    if (!ep.model) return;
    const keyField = AI_PROVIDER_SECRET_MAP[ep.provider];
    setSlotTestStatus((prev) => ({ ...prev, [moduleId]: { testing: true } }));
    try {
      const res = await testAIConnection({
        aiProvider: ep.provider,
        aiBaseUrl: ep.baseUrl,
        aiModel: ep.model,
        aiApiKey: drafts[keyField].trim(),
        aiProtocol: ep.protocol,
      });
      setSlotTestStatus((prev) => ({
        ...prev,
        [moduleId]: {
          testing: false,
          ok: true,
          text: `✓ ${ep.providerShortName} · ${res.model} (${res.ms}ms)`,
        },
      }));
    } catch (err) {
      setSlotTestStatus((prev) => ({
        ...prev,
        [moduleId]: {
          testing: false,
          ok: false,
          text: err instanceof Error ? err.message : '测试失败',
        },
      }));
    }
  };

  const handleFetchModelsForProvider = async (pid: AIProviderPreset) => {
    const ch = getProviderChannel(pid);
    const keyField = AI_PROVIDER_SECRET_MAP[pid];
    setFetchingModelsProvider(pid);
    setAiTestMsg(null);
    try {
      const list = await fetchAvailableAIModels({
        aiProvider: pid,
        aiBaseUrl: ch.baseUrl,
        aiApiKey: drafts[keyField].trim(),
      });
      setFetchedModelsByProvider((prev) => ({ ...prev, [pid]: list.slice(0, 30) }));
      if (list.length === 0) {
        setAiTestMsg({
          ok: false,
          text: `${AI_PROVIDER_PRESETS[pid].name} 未返回可用模型列表，请手动填写模型名`,
        });
      } else {
        setAiTestMsg({
          ok: true,
          text: `已从 ${AI_PROVIDER_PRESETS[pid].name} 拉取 ${list.length} 个可用模型`,
        });
      }
    } catch (err) {
      setAiTestMsg({
        ok: false,
        text: err instanceof Error ? err.message : '拉取模型列表失败',
      });
    } finally {
      setFetchingModelsProvider(null);
    }
  };

  const handleTestProviderChannel = async (pid: AIProviderPreset) => {
    const ch = getProviderChannel(pid);
    const keyField = AI_PROVIDER_SECRET_MAP[pid];
    const probeModel = AI_PROVIDER_PRESETS[pid].defaultModel;
    setAiTesting(true);
    setAiTestMsg(null);
    try {
      const res = await testAIConnection({
        aiProvider: pid,
        aiBaseUrl: ch.baseUrl,
        aiModel: probeModel,
        aiApiKey: drafts[keyField].trim(),
        aiProtocol: ch.protocol,
      });
      setAiTestMsg({
        ok: true,
        text: `${AI_PROVIDER_PRESETS[pid].name} 连通成功 · ${res.model} (${res.ms}ms)`,
      });
    } catch (err) {
      setAiTestMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'AI 接口连接失败',
      });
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

                {/* System 2: Multi-Provider Key Pool + Independent Module Routing */}
                {(() => {
                  const activeMeta = AI_PROVIDER_PRESETS[editingProvider];
                  const activeKeyField = AI_PROVIDER_SECRET_MAP[editingProvider];
                  const activeKeyStatus = getProviderSecretStatus(editingProvider);
                  const activeChannel = getProviderChannel(editingProvider);
                  const activeFetched = fetchedModelsByProvider[editingProvider] ?? [];

                  return (
                    <>
                      <div className="tv-setting-block">
                        <div className="tv-setting-label">
                          第一步 · AI 服务商密钥库（支持同时配置多个服务商）
                        </div>
                        <div className="tv-setting-desc">
                          每个服务商的 API Key、Base URL 与协议各自独立加密保存；点选下方卡片配置对应密钥，不会覆盖各模块分配
                        </div>

                        <div className="tv-provider-pool-grid">
                          {AI_PROVIDER_IDS.map((pid) => {
                            const meta = AI_PROVIDER_PRESETS[pid];
                            const keySt = getProviderSecretStatus(pid);
                            const isSelected = editingProvider === pid;
                            return (
                              <button
                                key={pid}
                                className={`tv-provider-pill-card ${isSelected ? 'active' : ''}`}
                                onClick={() => {
                                  setEditingProvider(pid);
                                  setAiTestMsg(null);
                                }}
                              >
                                <div className="tv-provider-pill-top">
                                  <span className="tv-provider-pill-name">{meta.name}</span>
                                  {keySt.configured ? (
                                    <span className="tv-provider-key-dot on">✓ 已配 Key</span>
                                  ) : pid === 'custom' ? (
                                    <span className="tv-provider-key-dot">可免密</span>
                                  ) : (
                                    <span className="tv-provider-key-dot">未配置</span>
                                  )}
                                </div>
                                <div className="tv-provider-pill-sub">{meta.tagline}</div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Selected Provider Editor Box */}
                      <div className="tv-provider-editor-box">
                        <div className="tv-provider-editor-head">
                          <span className="tv-setting-label">
                            正在配置：{activeMeta.name}
                            {activeKeyStatus.configured && (
                              <span className="tv-server-key-badge">
                                ✓ 已加密保存 ({activeKeyStatus.masked})
                              </span>
                            )}
                          </span>
                          <button
                            className="tv-preset-chip"
                            onClick={() => handleApplyProviderToAllModules(editingProvider)}
                            title="快捷操作：把 L1/L2/L3/L4/翻译 全部设为当前服务商"
                          >
                            全部 5 个模块套用 {activeMeta.shortName}
                          </button>
                        </div>

                        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                          <input
                            className="tv-input"
                            type="password"
                            value={drafts[activeKeyField]}
                            onChange={(e) =>
                              setDrafts((p) => ({ ...p, [activeKeyField]: e.target.value }))
                            }
                            placeholder={
                              activeKeyStatus.configured
                                ? `已加密保存（输入新的 ${activeMeta.shortName} Key 点保存可覆盖）`
                                : `粘贴 ${activeMeta.name} API Key...`
                            }
                          />
                          <button
                            className="tv-btn tv-btn-primary"
                            style={{ height: 32, padding: '0 12px' }}
                            disabled={
                              !drafts[activeKeyField].trim() || savingField === activeKeyField
                            }
                            onClick={() => commitSecret(activeKeyField)}
                          >
                            保存
                          </button>
                          {activeKeyStatus.configured && (
                            <button
                              className="tv-btn tv-btn-icon"
                              style={{ height: 32, width: 32 }}
                              onClick={() => clearSecret(activeKeyField)}
                              title={`清除 ${activeMeta.name} API Key`}
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                          <button
                            className="tv-btn active"
                            style={{ height: 32, padding: '0 10px' }}
                            disabled={aiTesting}
                            onClick={() => handleTestProviderChannel(editingProvider)}
                          >
                            {aiTesting ? '测中' : '测试'}
                          </button>
                        </div>

                        <div style={{ display: 'flex', gap: 6, marginTop: 8, alignItems: 'center' }}>
                          <input
                            className="tv-input"
                            value={activeChannel.baseUrl}
                            onChange={(e) =>
                              updateProviderChannel(editingProvider, { baseUrl: e.target.value })
                            }
                            placeholder={activeMeta.defaultBaseUrl}
                          />
                          <button
                            className="tv-btn active"
                            style={{ height: 32, padding: '0 10px', flexShrink: 0 }}
                            disabled={fetchingModelsProvider === editingProvider}
                            onClick={() => handleFetchModelsForProvider(editingProvider)}
                            title={`从 ${activeMeta.name} 拉取可用模型列表`}
                          >
                            {fetchingModelsProvider === editingProvider ? '拉取中...' : '拉取模型'}
                          </button>
                        </div>

                        <div className="tv-setting-row" style={{ marginTop: 8 }}>
                          <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                            协议模式（sub2api 选「自动」即可）
                          </span>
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
                                className={`tv-seg-btn ${
                                  activeChannel.protocol === p.id ? 'active' : ''
                                }`}
                                onClick={() =>
                                  updateProviderChannel(editingProvider, { protocol: p.id })
                                }
                              >
                                {p.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {activeMeta.needsProxyHint && (
                          <div className="tv-setting-desc" style={{ marginTop: 6 }}>
                            提示：{activeMeta.needsProxyHint}
                          </div>
                        )}

                        {activeFetched.length > 0 && (
                          <div className="tv-setting-desc" style={{ marginTop: 4, color: '#26a69a' }}>
                            已缓存 {activeFetched.length} 个 {activeMeta.shortName} 可用模型，可在下方对应模块直接点选填入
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

                      {/* Step 2: 5 Independent AI Module Assignments */}
                      <div className="tv-setting-block">
                        <div className="tv-setting-label">
                          第二步 · 各 AI 模块独立混搭配置（L1 / L2 / L3 / L4 / 翻译）
                        </div>
                        <div className="tv-setting-desc">
                          每个模块可自由指定不同服务商与模型（例如：L1 用 DeepSeek、L2 用 OpenAI、L3 用 Gemini、翻译用 DeepSeek）
                        </div>

                        <div className="tv-tier-config-grid">
                          {MODULE_META_LIST.map((mod) => {
                            const ep = resolveAIModuleEndpoint(settings, mod.id);
                            const isFocused = activeModuleSlot === mod.id;
                            const st = slotTestStatus[mod.id];
                            const keyField = AI_PROVIDER_SECRET_MAP[ep.provider];
                            const hasKey =
                              isProviderKeyConfigured(
                                ep.provider,
                                secretStatus,
                                settings.aiProvider
                              ) || Boolean(drafts[keyField]?.trim());
                            const modModels =
                              fetchedModelsByProvider[ep.provider] &&
                              fetchedModelsByProvider[ep.provider]!.length > 0
                                ? fetchedModelsByProvider[ep.provider]!
                                : AI_PROVIDER_PRESETS[ep.provider].models;

                            return (
                              <div
                                key={mod.id}
                                className={`tv-tier-slot ${mod.isTranslator ? 'translator' : ''} ${
                                  isFocused ? 'focused' : ''
                                }`}
                                onClick={() => setActiveModuleSlot(mod.id)}
                              >
                                <div className="tv-tier-slot-head" style={{ justifyContent: 'space-between' }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                                    <span
                                      className={`tv-tier-slot-badge ${
                                        mod.isTranslator ? 'translator' : ''
                                      }`}
                                    >
                                      {mod.badge}
                                    </span>
                                    <span className="tv-tier-slot-desc">{mod.desc}</span>
                                  </div>

                                  <select
                                    className="tv-slot-provider-select"
                                    value={ep.provider}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={(e) => {
                                      const nextPid = e.target.value as AIProviderPreset;
                                      updateModuleSlot(mod.id, { provider: nextPid });
                                      setSlotTestStatus((prev) => {
                                        const next = { ...prev };
                                        delete next[mod.id];
                                        return next;
                                      });
                                    }}
                                  >
                                    {AI_PROVIDER_IDS.map((pid) => {
                                      const ok = isProviderKeyConfigured(
                                        pid,
                                        secretStatus,
                                        settings.aiProvider
                                      );
                                      return (
                                        <option key={pid} value={pid}>
                                          {AI_PROVIDER_PRESETS[pid].name}
                                          {pid === 'custom' ? '' : ok ? ' ✓' : ' (未配Key)'}
                                        </option>
                                      );
                                    })}
                                  </select>
                                </div>

                                <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                                  <input
                                    className="tv-input"
                                    style={{ height: 30 }}
                                    value={ep.model}
                                    onFocus={() => setActiveModuleSlot(mod.id)}
                                    onChange={(e) =>
                                      updateModuleSlot(mod.id, { model: e.target.value })
                                    }
                                    placeholder={`输入 ${ep.providerShortName} 模型名...`}
                                  />
                                  <button
                                    className="tv-btn active"
                                    style={{ height: 30, padding: '0 10px', fontSize: 11.5 }}
                                    disabled={Boolean(st?.testing) || !ep.model.trim()}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleTestModuleSlot(mod.id);
                                    }}
                                  >
                                    {st?.testing ? '测中' : '测试'}
                                  </button>
                                </div>

                                {!hasKey && (
                                  <div className="tv-slot-warn-row">
                                    <span>⚠ {ep.providerName} 尚未保存 API Key</span>
                                    <button
                                      className="tv-slot-link-btn"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setEditingProvider(ep.provider);
                                        setAiTestMsg(null);
                                      }}
                                    >
                                      去上方配置
                                    </button>
                                  </div>
                                )}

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

                                {isFocused && (
                                  <div className="tv-preset-row" style={{ marginTop: 6 }}>
                                    <span style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                                      {ep.providerShortName} 快捷模型：
                                    </span>
                                    {modModels.slice(0, 10).map((m) => (
                                      <button
                                        key={m}
                                        className={`tv-preset-chip ${ep.model === m ? 'active' : ''}`}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          updateModuleSlot(mod.id, { model: m });
                                        }}
                                      >
                                        {m}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  );
                })()}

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
                      英文推理完成后自动交给「翻译模型」独立服务商输出专业中文，同时保留英文原版可折叠核对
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

                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">新抓取目标新闻自动 L1 极速评分</div>
                    <div className="tv-setting-desc">
                      后台监控发现突发新闻时自动用 L1 极速模块英文评估并交由翻译模块输出摘要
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
