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
    borderRadius:    theme.radius.sm,
    padding:         '0.625rem 0.875rem',
    fontFamily:      theme.font.family.mono,
    fontSize:        theme.font.size.sm,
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
        className="flex flex-col gap-4 p-6 sm:p-8 rounded-xl border w-full max-w-[22.5rem] mx-4"
        style={{
          backgroundColor: theme.bg.secondary,
          borderColor:     theme.border,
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
            placeholder="username"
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
            placeholder="password"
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
      </form>
    </div>
  );
}
