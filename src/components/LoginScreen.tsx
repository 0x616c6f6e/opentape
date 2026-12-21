import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck, User } from 'lucide-react';
import { loginAccount, ServerKeyStatus } from '../services/authService';

interface LoginScreenProps {
  passwordAuthEnabled: boolean;
  googleAuthEnabled: boolean;
  onSuccess: (username: string, serverKeys: ServerKeyStatus) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  passwordAuthEnabled,
  googleAuthEnabled,
  onSuccess,
}) => {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Read OAuth redirect error (?auth_error=...) and clean URL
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await loginAccount(username, password);
      onSuccess(res.username, res.serverKeys);
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请检查账号和密码');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="tv-login-page">
      <div className="tv-login-card">
        <div className="tv-login-brand">
          <div className="tv-brand-logo" style={{ width: 38, height: 38, fontSize: 16 }}>
            OT
          </div>
          <div>
            <div className="tv-login-title">OpenTape</div>
            <div className="tv-login-sub">美股 & 加密货币实时看盘与 AI 分析终端</div>
          </div>
        </div>

        {googleAuthEnabled && (
          <a href="/api/auth/google/start" className="tv-google-btn">
            <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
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
        )}

        {googleAuthEnabled && passwordAuthEnabled && (
          <div className="tv-login-divider">
            <span>或使用账号密码</span>
          </div>
        )}

        {passwordAuthEnabled && (
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="tv-login-fields">
              <label className="tv-login-field">
                <span>用户名</span>
                <div className="tv-login-input-wrap">
                  <User size={15} className="tv-login-icon" />
                  <input
                    className="tv-login-input"
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="admin"
                    required
                  />
                </div>
              </label>

              <label className="tv-login-field">
                <span>访问密码</span>
                <div className="tv-login-input-wrap">
                  <Lock size={15} className="tv-login-icon" />
                  <input
                    className="tv-login-input"
                    type={showPwd ? 'text' : 'password'}
                    autoComplete="current-password"
                    autoFocus={!googleAuthEnabled}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="请输入服务端配置的访问密码"
                    required
                  />
                  <button
                    type="button"
                    className="tv-login-eye"
                    onClick={() => setShowPwd((v) => !v)}
                    tabIndex={-1}
                    title={showPwd ? '隐藏密码' : '显示密码'}
                  >
                    {showPwd ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </label>
            </div>

            <button
              type="submit"
              className="tv-btn tv-btn-primary tv-login-submit"
              disabled={submitting || !password.trim()}
            >
              {submitting ? '正在验证...' : '登录看盘终端'}
            </button>
          </form>
        )}

        {error && <div className="tv-probe-box error" style={{ marginTop: 0 }}>{error}</div>}

        <div className="tv-login-foot">
          <ShieldCheck size={14} style={{ color: 'var(--up)' }} />
          <span>HttpOnly 签名会话保护 · API Key 服务端安全托管</span>
        </div>
      </div>
    </div>
  );
};
