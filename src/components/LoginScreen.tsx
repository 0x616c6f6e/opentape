import React, { useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck, User } from 'lucide-react';
import { loginAccount, ServerKeyStatus } from '../services/authService';

interface LoginScreenProps {
  onSuccess: (username: string, serverKeys: ServerKeyStatus) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onSuccess }) => {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      <form className="tv-login-card" onSubmit={handleSubmit}>
        <div className="tv-login-brand">
          <div className="tv-brand-logo" style={{ width: 38, height: 38, fontSize: 16 }}>
            OT
          </div>
          <div>
            <div className="tv-login-title">OpenTape</div>
            <div className="tv-login-sub">美股 & 加密货币实时看盘与 AI 分析终端</div>
          </div>
        </div>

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
                autoFocus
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

        {error && <div className="tv-probe-box error">{error}</div>}

        <button
          type="submit"
          className="tv-btn tv-btn-primary tv-login-submit"
          disabled={submitting || !password.trim()}
        >
          {submitting ? '正在验证...' : '登录看盘终端'}
        </button>

        <div className="tv-login-foot">
          <ShieldCheck size={14} style={{ color: 'var(--up)' }} />
          <span>HttpOnly 签名会话保护 · API Key 服务端安全托管</span>
        </div>
      </form>
    </div>
  );
};
