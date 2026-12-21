export interface ServerKeyStatus {
  finnhub: boolean;
  ai: boolean;
  jev: boolean;
  aiBaseUrl?: string;
  aiModel?: string;
}

export interface AuthStatus {
  authEnabled: boolean;
  passwordAuthEnabled: boolean;
  googleAuthEnabled: boolean;
  authenticated: boolean;
  username: string | null;
  serverKeys: ServerKeyStatus | null;
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const res = await fetch('/api/auth/status', { credentials: 'same-origin' });
  if (!res.ok) {
    // Fallback if running without backend middleware
    return {
      authEnabled: false,
      passwordAuthEnabled: false,
      googleAuthEnabled: false,
      authenticated: true,
      username: null,
      serverKeys: null,
    };
  }
  return res.json();
}

export async function loginAccount(
  username: string,
  password: string
): Promise<{ ok: true; username: string; serverKeys: ServerKeyStatus }> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string })?.error ?? `登录失败 (HTTP ${res.status})`);
  }
  return data;
}

export async function logoutAccount(): Promise<void> {
  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'same-origin',
  });
}
