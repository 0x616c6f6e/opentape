import React, { useEffect, useState } from 'react';
import { AlertTriangle, ShieldCheck } from 'lucide-react';

interface LoginScreenProps {
  googleConfigured: boolean;
  callbackUrl: string;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  googleConfigured,
  callbackUrl,
}) => {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authErr = params.get('auth_error');
    if (authErr) {
      setError(authErr);
      params.delete('auth_error');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${
        window.location.hash
      }`;
      window.history.replaceState({}, '', nextUrl);
    }
  }, []);

  return (
    <div className="tv-login-page">
      <div className="tv-login-card">
        <div className="tv-login-brand">
          <div className="tv-brand-logo" style={{ width: 42, height: 42, fontSize: 17 }}>
            OT
          </div>
          <div>
            <div className="tv-login-title">OpenTape</div>
            <div className="tv-login-sub">美股 & 加密货币实时看盘与 AI 分析终端</div>
          </div>
        </div>

        <div className="tv-login-desc">
          本终端强制通过 Google 账号认证访问。你的 API Key、代理配置、新闻监控目标与看盘偏好均按你的 Google 账号独立使用 AES-256-GCM 加密存储，彼此完全隔离且跨设备自动同步。
        </div>

        {googleConfigured ? (
          <a href="/api/auth/google/start" className="tv-google-btn">
            <svg width="19" height="19" viewBox="0 0 48 48" aria-hidden="true">
              <path
                fill="#EA4335"
                d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
              />
              <path
                fill="#4285F4"
                d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
              />
              <path
                fill="#FBBC05"
                d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
              />
              <path
                fill="#34A853"
                d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
              />
            </svg>
            <span>使用 Google 账号登录</span>
          </a>
        ) : (
          <div className="tv-login-setup-warn">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: 'var(--warn)' }}>
              <AlertTriangle size={15} />
              <span>服务端尚未配置 Google OAuth</span>
            </div>
            <div style={{ fontSize: 12, lineHeight: 1.55, color: 'var(--text-secondary)' }}>
              请在 1Panel / Docker 环境变量中设置以下参数后重启容器：
              <br />• <code>GOOGLE_CLIENT_ID</code>
              <br />• <code>GOOGLE_CLIENT_SECRET</code>
              <br />• <code>AUTH_SECRET</code>（用于加密每账号密钥库）
              <br />• 可选 <code>GOOGLE_ALLOWED_EMAILS</code>（限制允许登录的 Gmail）
              <br />Google 回调 URI 请填写：
              <br />
              <code style={{ wordBreak: 'break-all' }}>{callbackUrl}</code>
            </div>
          </div>
        )}

        {error && (
          <div className="tv-probe-box error" style={{ marginTop: 0 }}>
            {error}
          </div>
        )}

        <div className="tv-login-foot">
          <ShieldCheck size={14} style={{ color: 'var(--up)' }} />
          <span>强制 Google 认证 · 按账号 AES-256 加密隔离</span>
        </div>
      </div>
    </div>
  );
};
