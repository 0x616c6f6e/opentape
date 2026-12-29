import { AppSettings } from '../types/settings';
import { NewsMonitorConfig } from './newsMonitorService';

export interface GoogleUser {
  email: string;
  name: string;
  picture: string;
}

export interface SecretFieldStatus {
  configured: boolean;
  masked: string;
}

export type SecretFieldName =
  | 'finnhubKey'
  | 'aiApiKey'
  | 'aiKeyOpenai'
  | 'aiKeySub2api'
  | 'aiKeyGemini'
  | 'aiKeyDeepseek'
  | 'aiKeyCustom'
  | 'jevApiKey'
  | 'proxyUrl'
  | 'webhookUrl'
  | 'exchangeApiKey'
  | 'exchangeApiSecret'
  | 'exchangePassphrase';

export interface UserVaultSecretStatus {
  finnhubKey: SecretFieldStatus;
  aiApiKey: SecretFieldStatus;
  aiKeyOpenai: SecretFieldStatus;
  aiKeySub2api: SecretFieldStatus;
  aiKeyGemini: SecretFieldStatus;
  aiKeyDeepseek: SecretFieldStatus;
  aiKeyCustom: SecretFieldStatus;
  jevApiKey: SecretFieldStatus;
  proxyUrl: SecretFieldStatus;
  webhookUrl: SecretFieldStatus;
  exchangeApiKey?: SecretFieldStatus;
  exchangeApiSecret?: SecretFieldStatus;
  exchangePassphrase?: SecretFieldStatus;
}

export interface PublicUserVault {
  email: string;
  updatedAt: number;
  preferences: Partial<AppSettings>;
  newsConfig: NewsMonitorConfig | null;
  secretStatus: UserVaultSecretStatus;
}

export interface AuthStatus {
  authEnforced: boolean;
  googleConfigured: boolean;
  authenticated: boolean;
  user: GoogleUser | null;
  callbackUrl: string;
}

export const EMPTY_SECRET_STATUS: UserVaultSecretStatus = {
  finnhubKey: { configured: false, masked: '' },
  aiApiKey: { configured: false, masked: '' },
  aiKeyOpenai: { configured: false, masked: '' },
  aiKeySub2api: { configured: false, masked: '' },
  aiKeyGemini: { configured: false, masked: '' },
  aiKeyDeepseek: { configured: false, masked: '' },
  aiKeyCustom: { configured: false, masked: '' },
  jevApiKey: { configured: false, masked: '' },
  proxyUrl: { configured: false, masked: '' },
  webhookUrl: { configured: false, masked: '' },
  exchangeApiKey: { configured: false, masked: '' },
  exchangeApiSecret: { configured: false, masked: '' },
  exchangePassphrase: { configured: false, masked: '' },
};

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const res = await fetch('/api/auth/status', { credentials: 'same-origin' });
  if (!res.ok) {
    throw new Error(`认证状态检查失败 (HTTP ${res.status})`);
  }
  return res.json();
}

export async function logoutAccount(): Promise<void> {
  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'same-origin',
  });
}

export async function fetchUserVault(): Promise<PublicUserVault> {
  const res = await fetch('/api/user/vault', { credentials: 'same-origin' });
  if (!res.ok) {
    throw new Error(`加载账号配置失败 (HTTP ${res.status})`);
  }
  return res.json();
}

export async function saveUserVault(patch: {
  preferences?: Partial<AppSettings>;
  secrets?: Partial<Record<SecretFieldName, string>>;
  newsConfig?: NewsMonitorConfig;
}): Promise<PublicUserVault> {
  const res = await fetch('/api/user/vault', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `保存账号配置失败 (HTTP ${res.status})`);
  }
  return data as PublicUserVault;
}

export async function deleteUserSecret(field: SecretFieldName): Promise<PublicUserVault> {
  const res = await fetch(`/api/user/secret?field=${encodeURIComponent(field)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `清除密钥失败 (HTTP ${res.status})`);
  }
  return data as PublicUserVault;
}
