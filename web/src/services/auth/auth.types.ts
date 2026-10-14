export type AuthMode = 'login' | 'register' | 'forgot-password' | 'reset-password';
export type AuthState = { error?: string; message?: string; fieldErrors?: Record<string, string> };
export type AuthSession = { token: string; expiresAt: string; user: { id: string; email: string; name: string } };
