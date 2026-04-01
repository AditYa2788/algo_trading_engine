import { useState } from "react";
import { useAuthStore } from "../store/authStore";
import LoginAnimatedPage from "./LoginAnimatedPage";

export function LoginPage() {
  const login = useAuthStore((s) => s.login);
  const loggingIn = useAuthStore((s) => s.loggingIn);
  const loginError = useAuthStore((s) => s.loginError);

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!username || !password) return;
    await login(username, password);
  };

  return (
    <LoginAnimatedPage
      username={username}
      password={password}
      onUsernameChange={setUsername}
      onPasswordChange={setPassword}
      onSubmit={handleSubmit}
      loading={loggingIn}
      error={loginError}
    />
  );
}