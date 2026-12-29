import React, { useEffect, useState } from 'react';
import {
  BellRing,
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
  getPresetModelsForChannel,
  getTierDefaultsForChannel,
  isAntigravityChannel,
  isProviderKeyConfigured,
  ProxyTestResult,
  resolveAIModuleEndpoint,
  testProxyConnectivity,
  WebhookFormat,
} from '../types/settings';
import { fetchAvailableAIModels, testAIConnection } from '../services/aiAnalysisService';
import { testJevConnection } from '../services/jevService';
import { CRYPTO_PROVIDER_LABELS, CryptoProvider } from '../services/cryptoService';
import {
  testWebhookConnection,
  WEBHOOK_FORMAT_LABELS,
} from '../services/webhookService';
import {
  GoogleUser,
  SecretFieldName,
  UserVaultSecretStatus,
} from '../services/authService';

export type SettingsTab = 'appearance' | 'chart' | 'network' | 'ai' | 'webhook';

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
  webhookUrl: '',
  exchangeApiKey: '',
  exchangeApiSecret: '',
  exchangePassphrase: '',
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
  const [aiStep, setAiStep] = useState<'providers' | 'modules'>('providers');
  const [editingProvider, setEditingProvider] = useState<AIProviderPreset | 'jev'>(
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
  const [webhookTesting, setWebhookTesting] = useState(false);
  const [webhookTestMsg, setWebhookTestMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Local draft inputs for secrets (cleared immediately after encrypted save to server!)
  const [drafts, setDrafts] = useState<Record<SecretFieldName, string>>({ ...EMPTY_DRAFTS });
  const [savingField, setSavingField] = useState<SecretFieldName | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setAiStep('providers');
      setEditingProvider(settings.aiProvider || 'openai');
      setTestResult(null);
      setTestError(null);
      setAiTestMsg(null);
      setSlotTestStatus({});
      setJevTestMsg(null);
      setWebhookTestMsg(null);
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
        ? getDefaultModelForProviderModule(
            patch.provider,
            moduleId,
            getProviderChannel(patch.provider)
          )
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
    const ch = getProviderChannel(pid);
    const td = getTierDefaultsForChannel(pid, ch);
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
        aiProtocol: ch.protocol,
      });
      setFetchedModelsByProvider((prev) => ({ ...prev, [pid]: list.slice(0, 100) }));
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
    let probeModel = AI_PROVIDER_PRESETS[pid].defaultModel;
    if (isAntigravityChannel(ch)) {
      const fetched = fetchedModelsByProvider[pid] ?? [];
      const moduleMatch = (['L2', 'L1', 'L3', 'L4', 'translator'] as AIModuleId[])
        .map((slot) => resolveAIModuleEndpoint(settings, slot))
        .find((ep) => ep.provider === pid && /^(claude|gemini)/i.test(ep.model));
      probeModel =
        moduleMatch?.model ||
        getTierDefaultsForChannel(pid, ch).aiModelFast ||
        fetched[0];
    }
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

  const handleTestWebhook = async () => {
    setWebhookTesting(true);
    setWebhookTestMsg(null);
    try {
      const res = await testWebhookConnection({
        format: settings.webhookFormat,
        webhookUrl: drafts.webhookUrl.trim(),
        channel: settings.webhookChannel,
      });
      setWebhookTestMsg({
        ok: true,
        text: `测试信号推送成功 · ${res.format} (${res.ms}ms)`,
      });
    } catch (err) {
      setWebhookTestMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Webhook 测试失败',
      });
    } finally {
      setWebhookTesting(false);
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
            <button
              className={`tv-settings-nav-item ${tab === 'webhook' ? 'active' : ''}`}
              onClick={() => setTab('webhook')}
            >
              <BellRing size={15} />
              <span>信号推送</span>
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
                      {[
                        { label: '新浪/腾讯美股', item: testResult.sina },
                        { label: 'Yahoo Finance', item: testResult.yahoo },
                        { label: 'OKX', item: testResult.okx },
                        { label: 'Gate.io', item: testResult.gate },
                        { label: 'Binance 币安', item: testResult.binance },
                        { label: 'Bybit', item: testResult.bybit },
                      ]
                        .filter((row): row is { label: string; item: NonNullable<typeof row.item> } =>
                          Boolean(row.item)
                        )
                        .map(({ label, item }) => (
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
                    <div className="tv-setting-label">加密货币优先数据源</div>
                    <div className="tv-setting-desc">
                      支持 OKX、Gate.io、币安、Bybit 实时行情与 WebSocket，优先源异常时自动回退
                    </div>
                  </div>
                  <div className="tv-seg-group">
                    {(['auto', 'okx', 'gate', 'binance', 'bybit'] as CryptoProvider[]).map((cp) => (
                      <button
                        key={cp}
                        className={`tv-seg-btn ${settings.cryptoProvider === cp ? 'active' : ''}`}
                        onClick={() => onUpdate({ cryptoProvider: cp })}
                      >
                        {CRYPTO_PROVIDER_LABELS[cp]}
                      </button>
                    ))}
                  </div>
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
                {/* Clean 2-Step AI Setup Flow */}
                {(() => {
                  const configuredCount =
                    AI_PROVIDER_IDS.filter((pid) => getProviderSecretStatus(pid).configured).length +
                    (secretStatus.jevApiKey.configured ? 1 : 0);

                  return (
                    <>
                      <div className="tv-ai-stepper">
                        <button
                          className={`tv-ai-step-btn ${aiStep === 'providers' ? 'active' : ''}`}
                          onClick={() => setAiStep('providers')}
                        >
                          <span className="tv-ai-step-title">① 服务商 Key / Base URL</span>
                          <span className="tv-ai-step-badge">{configuredCount} 已配置</span>
                        </button>
                        <button
                          className={`tv-ai-step-btn ${aiStep === 'modules' ? 'active' : ''}`}
                          onClick={() => setAiStep('modules')}
                        >
                          <span className="tv-ai-step-title">② 各模块使用的 AI</span>
                          <span className="tv-ai-step-badge">5 个模块</span>
                        </button>
                      </div>

                      {/* STEP 1: Configure each AI server's Key & Base URL */}
                      {aiStep === 'providers' && (
                        <>
                          <div className="tv-setting-block">
                            <div className="tv-setting-desc">
                              先点选下方你要使用的 AI 服务商，分别填入 API Key 和 Base URL 并保存；配置好后再切到「② 各模块使用的 AI」自由分配
                            </div>
                            <div className="tv-provider-tab-bar" style={{ marginTop: 8 }}>
                              {AI_PROVIDER_IDS.map((pid) => {
                                const meta = AI_PROVIDER_PRESETS[pid];
                                const ok = getProviderSecretStatus(pid).configured;
                                return (
                                  <button
                                    key={pid}
                                    className={`tv-provider-tab ${
                                      editingProvider === pid ? 'active' : ''
                                    }`}
                                    onClick={() => {
                                      setEditingProvider(pid);
                                      setAiTestMsg(null);
                                    }}
                                  >
                                    <span>{meta.shortName}</span>
                                    {ok && <span className="tv-provider-tab-ok">✓</span>}
                                  </button>
                                );
                              })}
                              <button
                                className={`tv-provider-tab ${
                                  editingProvider === 'jev' ? 'active' : ''
                                }`}
                                onClick={() => {
                                  setEditingProvider('jev');
                                  setJevTestMsg(null);
                                }}
                              >
                                <Zap size={12} style={{ color: '#f59e0b' }} />
                                <span>Jev 极速</span>
                                {secretStatus.jevApiKey.configured && (
                                  <span className="tv-provider-tab-ok">✓</span>
                                )}
                              </button>
                            </div>
                          </div>

                          {editingProvider === 'jev' ? (
                            <div className="tv-provider-editor-box">
                              <div className="tv-provider-editor-head">
                                <span className="tv-setting-label">
                                  TypeSafe AI · Jev 极速初筛引擎
                                  {secretStatus.jevApiKey.configured && (
                                    <span className="tv-server-key-badge">
                                      ✓ 已加密保存 ({secretStatus.jevApiKey.masked})
                                    </span>
                                  )}
                                </span>
                              </div>
                              <div className="tv-setting-desc" style={{ marginTop: 3 }}>
                                70~300ms 强类型概率模型，专用于新闻毫秒初筛与自选池状态扫描
                              </div>

                              <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
                                <input
                                  className="tv-input"
                                  type="password"
                                  value={drafts.jevApiKey}
                                  onChange={(e) =>
                                    setDrafts((p) => ({ ...p, jevApiKey: e.target.value }))
                                  }
                                  placeholder={
                                    secretStatus.jevApiKey.configured
                                      ? '已加密保存（输入新 Key 点保存可覆盖）'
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
                                  {jevTesting ? '测中' : '测试'}
                                </button>
                              </div>

                              <div
                                style={{
                                  display: 'grid',
                                  gridTemplateColumns: '1fr 140px',
                                  gap: 8,
                                  marginTop: 10,
                                }}
                              >
                                <div className="tv-setting-block">
                                  <div className="tv-setting-label" style={{ fontSize: 12 }}>
                                    Base Endpoint
                                  </div>
                                  <input
                                    className="tv-input"
                                    value={settings.jevEndpoint}
                                    onChange={(e) => onUpdate({ jevEndpoint: e.target.value })}
                                    placeholder="https://api.typesafe.ai/v1/systemone"
                                  />
                                </div>
                                <div className="tv-setting-block">
                                  <div className="tv-setting-label" style={{ fontSize: 12 }}>
                                    Model
                                  </div>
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
                                  <div className="tv-setting-desc">
                                    自动打方向概率、影响分与突发概率
                                  </div>
                                </div>
                                <button
                                  role="switch"
                                  aria-checked={settings.jevAutoScreenNews}
                                  className={`tv-switch ${settings.jevAutoScreenNews ? 'on' : ''}`}
                                  onClick={() =>
                                    onUpdate({ jevAutoScreenNews: !settings.jevAutoScreenNews })
                                  }
                                >
                                  <span className="tv-switch-thumb" />
                                </button>
                              </div>

                              <div className="tv-setting-row" style={{ marginTop: 8 }}>
                                <div>
                                  <div className="tv-setting-label" style={{ fontSize: 12.5 }}>
                                    仅 Jev 判定高影响（≥7分）才弹窗响铃
                                  </div>
                                  <div className="tv-setting-desc">自动过滤低分水文告警</div>
                                </div>
                                <button
                                  role="switch"
                                  aria-checked={settings.jevHighImpactOnlyAlert}
                                  className={`tv-switch ${
                                    settings.jevHighImpactOnlyAlert ? 'on' : ''
                                  }`}
                                  onClick={() =>
                                    onUpdate({
                                      jevHighImpactOnlyAlert: !settings.jevHighImpactOnlyAlert,
                                    })
                                  }
                                >
                                  <span className="tv-switch-thumb" />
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
                          ) : (
                            (() => {
                              const pid = editingProvider;
                              const activeMeta = AI_PROVIDER_PRESETS[pid];
                              const activeKeyField = AI_PROVIDER_SECRET_MAP[pid];
                              const activeKeyStatus = getProviderSecretStatus(pid);
                              const activeChannel = getProviderChannel(pid);
                              const activeFetched = fetchedModelsByProvider[pid] ?? [];

                              return (
                                <div className="tv-provider-editor-box">
                                  <div className="tv-provider-editor-head">
                                    <span className="tv-setting-label">
                                      {activeMeta.name}
                                      {activeKeyStatus.configured && (
                                        <span className="tv-server-key-badge">
                                          ✓ 已保存 ({activeKeyStatus.masked})
                                        </span>
                                      )}
                                    </span>
                                    <button
                                      className="tv-preset-chip"
                                      onClick={() => handleApplyProviderToAllModules(pid)}
                                      title="快捷操作：把 L1/L2/L3/L4/翻译 全部设为当前服务商"
                                    >
                                      5 个模块全部套用 {activeMeta.shortName}
                                    </button>
                                  </div>
                                  <div className="tv-setting-desc" style={{ marginTop: 3 }}>
                                    {activeMeta.tagline}
                                  </div>

                                  <div className="tv-setting-block" style={{ marginTop: 10 }}>
                                    <div className="tv-setting-label" style={{ fontSize: 12 }}>
                                      API Key（按账号加密保存）
                                    </div>
                                    <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                                      <input
                                        className="tv-input"
                                        type="password"
                                        value={drafts[activeKeyField]}
                                        onChange={(e) =>
                                          setDrafts((p) => ({
                                            ...p,
                                            [activeKeyField]: e.target.value,
                                          }))
                                        }
                                        placeholder={
                                          activeKeyStatus.configured
                                            ? `已加密保存（输入新 ${activeMeta.shortName} Key 点保存可覆盖）`
                                            : `粘贴 ${activeMeta.name} API Key...`
                                        }
                                      />
                                      <button
                                        className="tv-btn tv-btn-primary"
                                        style={{ height: 32, padding: '0 12px' }}
                                        disabled={
                                          !drafts[activeKeyField].trim() ||
                                          savingField === activeKeyField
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
                                    </div>
                                  </div>

                                  <div className="tv-setting-block" style={{ marginTop: 10 }}>
                                    <div className="tv-setting-label" style={{ fontSize: 12 }}>
                                      Base URL
                                    </div>
                                    <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                                      <input
                                        className="tv-input"
                                        value={activeChannel.baseUrl}
                                        onChange={(e) =>
                                          updateProviderChannel(pid, { baseUrl: e.target.value })
                                        }
                                        placeholder={activeMeta.defaultBaseUrl}
                                      />
                                      <button
                                        className="tv-btn active"
                                        style={{ height: 32, padding: '0 10px', flexShrink: 0 }}
                                        disabled={aiTesting}
                                        onClick={() => handleTestProviderChannel(pid)}
                                      >
                                        {aiTesting ? '测中' : '测试连通'}
                                      </button>
                                      <button
                                        className="tv-btn"
                                        style={{ height: 32, padding: '0 10px', flexShrink: 0 }}
                                        disabled={fetchingModelsProvider === pid}
                                        onClick={() => handleFetchModelsForProvider(pid)}
                                      >
                                        {fetchingModelsProvider === pid ? '拉取中' : '拉取模型'}
                                      </button>
                                    </div>
                                  </div>

                                  <div className="tv-setting-row" style={{ marginTop: 10 }}>
                                    <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                                      兼容协议（sub2api 走 Antigravity 选「Antigravity」）
                                    </span>
                                    <div className="tv-seg-group">
                                      {(
                                        [
                                          { id: 'auto', label: '自动' },
                                          { id: 'openai-chat', label: 'Chat' },
                                          { id: 'openai-responses', label: 'Responses' },
                                          { id: 'anthropic', label: 'Claude' },
                                          { id: 'antigravity', label: 'Antigravity' },
                                        ] as Array<{ id: AIProtocol; label: string }>
                                      ).map((p) => (
                                        <button
                                          key={p.id}
                                          className={`tv-seg-btn ${
                                            activeChannel.protocol === p.id ? 'active' : ''
                                          }`}
                                          onClick={() =>
                                            updateProviderChannel(pid, { protocol: p.id })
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
                                    <div
                                      className="tv-setting-desc"
                                      style={{ marginTop: 4, color: '#26a69a' }}
                                    >
                                      ✓ 已拉取 {activeFetched.length} 个 {activeMeta.shortName} 可用模型，可在「② 各模块使用的 AI」直接点选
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
                              );
                            })()
                          )}

                          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                            <button
                              className="tv-btn tv-btn-primary"
                              style={{ height: 32 }}
                              onClick={() => setAiStep('modules')}
                            >
                              下一步：设置各模块使用的 AI →
                            </button>
                          </div>
                        </>
                      )}

                      {/* STEP 2: Assign Provider + Model for each AI Module */}
                      {aiStep === 'modules' && (
                        <>
                          <div className="tv-pipeline-summary">
                            <span>当前路由：</span>
                            {MODULE_META_LIST.map((mod) => {
                              const ep = resolveAIModuleEndpoint(settings, mod.id);
                              return (
                                <span key={mod.id} className="tv-pipeline-chip">
                                  {mod.id === 'translator' ? '翻译' : mod.id}: {ep.providerShortName}
                                </span>
                              );
                            })}
                          </div>

                          <div className="tv-tier-config-grid" style={{ marginTop: 0 }}>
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
                                  : getPresetModelsForChannel(
                                      ep.provider,
                                      getProviderChannel(ep.provider)
                                    );

                              return (
                                <div
                                  key={mod.id}
                                  className={`tv-tier-slot ${mod.isTranslator ? 'translator' : ''} ${
                                    isFocused ? 'focused' : ''
                                  }`}
                                  onClick={() => setActiveModuleSlot(mod.id)}
                                >
                                  <div
                                    className="tv-tier-slot-head"
                                    style={{ justifyContent: 'space-between' }}
                                  >
                                    <div
                                      style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 7,
                                        flexWrap: 'wrap',
                                      }}
                                    >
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
                                          setAiStep('providers');
                                          setAiTestMsg(null);
                                        }}
                                      >
                                        返回第一步配置 Key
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
                                      <span
                                        style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}
                                      >
                                        {ep.providerShortName} 快捷模型：
                                      </span>
                                      {modModels.slice(0, 10).map((m) => (
                                        <button
                                          key={m}
                                          className={`tv-preset-chip ${
                                            ep.model === m ? 'active' : ''
                                          }`}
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

                          <div className="tv-setting-row">
                            <div>
                              <div className="tv-setting-label">默认使用英语进行推理</div>
                              <div className="tv-setting-desc">
                                以华尔街英文金融语境执行 K 线与财报推理，提升美股与加密准确度
                              </div>
                            </div>
                            <button
                              role="switch"
                              aria-checked={settings.aiReasoningInEnglish}
                              className={`tv-switch ${settings.aiReasoningInEnglish ? 'on' : ''}`}
                              onClick={() =>
                                onUpdate({
                                  aiReasoningInEnglish: !settings.aiReasoningInEnglish,
                                })
                              }
                            >
                              <span className="tv-switch-thumb" />
                            </button>
                          </div>

                          <div className="tv-setting-row">
                            <div>
                              <div className="tv-setting-label">启用独立翻译 AI 转为中文</div>
                              <div className="tv-setting-desc">
                                英文推理完成后自动交给上方「翻译模型」输出专业中文
                              </div>
                            </div>
                            <button
                              role="switch"
                              aria-checked={settings.aiTranslateToZh}
                              className={`tv-switch ${settings.aiTranslateToZh ? 'on' : ''}`}
                              onClick={() =>
                                onUpdate({ aiTranslateToZh: !settings.aiTranslateToZh })
                              }
                            >
                              <span className="tv-switch-thumb" />
                            </button>
                          </div>

                          <div className="tv-setting-row">
                            <div>
                              <div className="tv-setting-label">新抓取目标新闻自动 L1 极速评分</div>
                              <div className="tv-setting-desc">
                                后台监控抓到新消息时自动用 L1 评分，并可自动推送到 Webhook
                              </div>
                            </div>
                            <button
                              role="switch"
                              aria-checked={settings.aiAutoAnalyzeNews}
                              className={`tv-switch ${settings.aiAutoAnalyzeNews ? 'on' : ''}`}
                              onClick={() =>
                                onUpdate({ aiAutoAnalyzeNews: !settings.aiAutoAnalyzeNews })
                              }
                            >
                              <span className="tv-switch-thumb" />
                            </button>
                          </div>

                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                            }}
                          >
                            <button
                              className="tv-btn"
                              style={{ height: 30 }}
                              onClick={() => setAiStep('providers')}
                            >
                              ← 返回配置服务商 Key
                            </button>
                            <button
                              className="tv-btn active"
                              style={{ height: 30 }}
                              onClick={() => setTab('webhook')}
                            >
                              配置信号 Webhook 推送 →
                            </button>
                          </div>
                        </>
                      )}
                    </>
                  );
                })()}
              </div>
            )}

            {tab === 'webhook' && (
              <div className="tv-settings-section">
                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">启用 Webhook 自动信号推送</div>
                    <div className="tv-setting-desc">
                      当 AI 抓到高影响目标新闻信号、Jev 突发告警或价格预警触发时，自动推送到你的飞书 / 钉钉 / 企业微信 / Discord / Telegram / Bark / 自建服务
                    </div>
                  </div>
                  <button
                    role="switch"
                    aria-checked={settings.webhookEnabled}
                    className={`tv-switch ${settings.webhookEnabled ? 'on' : ''}`}
                    onClick={() => onUpdate({ webhookEnabled: !settings.webhookEnabled })}
                  >
                    <span className="tv-switch-thumb" />
                  </button>
                </div>

                <div className="tv-setting-block">
                  <div className="tv-setting-label">
                    Webhook 接收地址（按 Google 账号加密保存）
                    {secretStatus.webhookUrl?.configured && (
                      <span className="tv-server-key-badge">
                        ✓ 已保存 ({secretStatus.webhookUrl.masked})
                      </span>
                    )}
                  </div>
                  <div className="tv-setting-desc">
                    支持直接粘贴 Server酱 (`https://sctapi.ftqq.com/SCTxxx.send`)、飞书、钉钉、企业微信、Discord、Bark 或 Telegram 地址
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                    <input
                      className="tv-input"
                      type="password"
                      value={drafts.webhookUrl}
                      onChange={(e) => setDrafts((p) => ({ ...p, webhookUrl: e.target.value }))}
                      placeholder={
                        secretStatus.webhookUrl?.configured
                          ? '已加密保存（输入新 Webhook URL 点保存可覆盖）'
                          : 'https://open.feishu.cn/open-apis/bot/v2/hook/...'
                      }
                    />
                    <button
                      className="tv-btn tv-btn-primary"
                      style={{ height: 32, padding: '0 12px' }}
                      disabled={!drafts.webhookUrl.trim() || savingField === 'webhookUrl'}
                      onClick={() => commitSecret('webhookUrl')}
                    >
                      保存
                    </button>
                    {secretStatus.webhookUrl?.configured && (
                      <button
                        className="tv-btn tv-btn-icon"
                        style={{ height: 32, width: 32 }}
                        onClick={() => clearSecret('webhookUrl')}
                        title="清除已保存 Webhook URL"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                    <button
                      className="tv-btn active"
                      style={{ height: 32, padding: '0 10px', flexShrink: 0 }}
                      disabled={webhookTesting}
                      onClick={handleTestWebhook}
                    >
                      {webhookTesting ? '发送中' : '测试推送'}
                    </button>
                  </div>
                  {webhookTestMsg && (
                    <div
                      className={`tv-probe-box ${webhookTestMsg.ok ? '' : 'error'}`}
                      style={{ color: webhookTestMsg.ok ? '#26a69a' : undefined }}
                    >
                      {webhookTestMsg.ok ? '✓ ' : '✕ '}
                      {webhookTestMsg.text}
                    </div>
                  )}
                </div>

                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">消息推送格式</div>
                    <div className="tv-setting-desc">
                      默认根据 URL 自动识别平台卡片格式，也可手动指定
                    </div>
                  </div>
                  <select
                    className="tv-slot-provider-select"
                    style={{ height: 30, minWidth: 168 }}
                    value={settings.webhookFormat}
                    onChange={(e) =>
                      onUpdate({ webhookFormat: e.target.value as WebhookFormat })
                    }
                  >
                    {(Object.keys(WEBHOOK_FORMAT_LABELS) as WebhookFormat[]).map((fmt) => (
                      <option key={fmt} value={fmt}>
                        {WEBHOOK_FORMAT_LABELS[fmt]}
                      </option>
                    ))}
                  </select>
                </div>

                {(settings.webhookFormat === 'auto' || settings.webhookFormat === 'serverchan') && (
                  <div className="tv-setting-block">
                    <div className="tv-setting-label">
                      Server酱通道参数 `channel`（可选）
                    </div>
                    <div className="tv-setting-desc">
                      仅在使用 Server酱（`sctapi.ftqq.com`）时生效，留空使用账号默认通道，或指定如 `9`（方糖服务号）
                    </div>
                    <div style={{ display: 'flex', gap: 6, marginTop: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      <input
                        className="tv-input"
                        style={{ maxWidth: 160, height: 30 }}
                        value={settings.webhookChannel}
                        onChange={(e) => onUpdate({ webhookChannel: e.target.value })}
                        placeholder="如 9（留空走默认）"
                      />
                      {[
                        { label: '9 · 方糖服务号', val: '9' },
                        { label: '18 · 企微应用', val: '18' },
                        { label: '66 · 企微群机器人', val: '66' },
                        { label: '清空', val: '' },
                      ].map((ch) => (
                        <button
                          key={ch.label}
                          className={`tv-preset-chip ${
                            settings.webhookChannel === ch.val && ch.val !== '' ? 'active' : ''
                          }`}
                          onClick={() => onUpdate({ webhookChannel: ch.val })}
                        >
                          {ch.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">AI / Jev 最低推送影响分</div>
                    <div className="tv-setting-desc">
                      仅当事件影响分达到该阈值及以上时自动触发推送（防止噪音刷屏）
                    </div>
                  </div>
                  <div className="tv-seg-group">
                    {[5, 6, 7, 8, 9].map((score) => (
                      <button
                        key={score}
                        className={`tv-seg-btn ${
                          settings.webhookMinImpact === score ? 'active' : ''
                        }`}
                        onClick={() => onUpdate({ webhookMinImpact: score })}
                      >
                        ≥{score}分
                      </button>
                    ))}
                  </div>
                </div>

                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">信号方向过滤</div>
                    <div className="tv-setting-desc">
                      选择仅推送明确利好/利空方向信号，或推送全部高影响事件
                    </div>
                  </div>
                  <div className="tv-seg-group">
                    <button
                      className={`tv-seg-btn ${
                        settings.webhookSentimentFilter === 'directional' ? 'active' : ''
                      }`}
                      onClick={() => onUpdate({ webhookSentimentFilter: 'directional' })}
                    >
                      仅利好/利空
                    </button>
                    <button
                      className={`tv-seg-btn ${
                        settings.webhookSentimentFilter === 'all' ? 'active' : ''
                      }`}
                      onClick={() => onUpdate({ webhookSentimentFilter: 'all' })}
                    >
                      含中性重大事件
                    </button>
                  </div>
                </div>

                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">AI 自动新闻评分信号推送</div>
                    <div className="tv-setting-desc">
                      新闻雷达抓取新消息并由 L1 AI 评分达标后自动推送
                      {!settings.aiAutoAnalyzeNews && (
                        <button
                          className="tv-slot-link-btn"
                          style={{ marginLeft: 8 }}
                          onClick={() => onUpdate({ aiAutoAnalyzeNews: true })}
                        >
                          一键开启 L1 自动评分
                        </button>
                      )}
                    </div>
                  </div>
                  <button
                    role="switch"
                    aria-checked={settings.webhookPushOnAINews}
                    className={`tv-switch ${settings.webhookPushOnAINews ? 'on' : ''}`}
                    onClick={() =>
                      onUpdate({ webhookPushOnAINews: !settings.webhookPushOnAINews })
                    }
                  >
                    <span className="tv-switch-thumb" />
                  </button>
                </div>

                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">Jev 毫秒突发信号推送</div>
                    <div className="tv-setting-desc">
                      Jev 初筛发现高影响突发消息时立即推送
                    </div>
                  </div>
                  <button
                    role="switch"
                    aria-checked={settings.webhookPushOnJevSignal}
                    className={`tv-switch ${settings.webhookPushOnJevSignal ? 'on' : ''}`}
                    onClick={() =>
                      onUpdate({ webhookPushOnJevSignal: !settings.webhookPushOnJevSignal })
                    }
                  >
                    <span className="tv-switch-thumb" />
                  </button>
                </div>

                <div className="tv-setting-row">
                  <div>
                    <div className="tv-setting-label">K 线价格预警触发推送</div>
                    <div className="tv-setting-desc">
                      在图表上右键设置的突破/跌破价格预警触达时同步推送
                    </div>
                  </div>
                  <button
                    role="switch"
                    aria-checked={settings.webhookPushOnPriceAlert}
                    className={`tv-switch ${settings.webhookPushOnPriceAlert ? 'on' : ''}`}
                    onClick={() =>
                      onUpdate({ webhookPushOnPriceAlert: !settings.webhookPushOnPriceAlert })
                    }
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
