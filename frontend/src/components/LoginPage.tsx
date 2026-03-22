import { useState } from 'react';
import { useAuthStore } from '../store/authStore';
import { theme } from '../theme';

export function LoginPage() {
  const login      = useAuthStore((s) => s.login);
  const loggingIn  = useAuthStore((s) => s.loggingIn);
  const loginError = useAuthStore((s) => s.loginError);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username || !password) return;
    await login(username, password);
  };

  const inputStyle: React.CSSProperties = {
    backgroundColor: theme.bg.primary,
    border:          `1px solid ${theme.border}`,
    color:           theme.text.primary,
    borderRadius:    6,
    padding:         '10px 14px',
    fontFamily:      "'JetBrains Mono', monospace",
    fontSize:        13,
    width:           '100%',
    outline:         'none',
  };

  return (
    <div
      className="flex items-center justify-center w-full h-screen"
      style={{ backgroundColor: theme.bg.primary }}
    >
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-4 p-8 rounded-xl border"
        style={{
          backgroundColor: theme.bg.secondary,
          borderColor:     theme.border,
          width:           360,
        }}
      >
        {/* Logo */}
        <div className="flex flex-col items-center gap-1 mb-2">
          <span
            className="font-bold text-lg tracking-widest uppercase"
            style={{ color: theme.accent }}
          >
            Synthetic-Bull
          </span>
          <span className="text-xs font-mono" style={{ color: theme.text.muted }}>
            NextBull Exchange Simulator
          </span>
        </div>

        {/* Username */}
        <div className="flex flex-col gap-1">
          <label className="text-xs font-mono" style={{ color: theme.text.muted }}>
            Username
          </label>
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="demo"
            autoFocus
            autoComplete="username"
            style={inputStyle}
          />
        </div>

        {/* Password */}
        <div className="flex flex-col gap-1">
          <label className="text-xs font-mono" style={{ color: theme.text.muted }}>
            Password
          </label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="demo123"
            autoComplete="current-password"
            style={inputStyle}
          />
        </div>

        {/* Error */}
        {loginError && (
          <span className="text-xs font-mono" style={{ color: theme.status.disconnected }}>
            {loginError}
          </span>
        )}

        {/* Submit */}
        <button
          type="submit"
          disabled={loggingIn}
          className="w-full py-2.5 text-sm font-mono font-bold rounded-lg transition-colors"
          style={{
            backgroundColor: loggingIn ? theme.accent + '60' : theme.accent,
            color:           theme.bg.primary,
            border:          'none',
            cursor:          loggingIn ? 'not-allowed' : 'pointer',
          }}
        >
          {loggingIn ? 'Logging in…' : 'Login'}
        </button>

        {/* Demo hint */}
        <div
          className="text-xs font-mono text-center mt-1 p-2 rounded"
          style={{ backgroundColor: theme.bg.tertiary, color: theme.text.muted }}
        >
          Demo accounts: <b>demo</b>/demo123 &middot; <b>judge</b>/judge123
        </div>
      </form>
    </div>
  );
}
