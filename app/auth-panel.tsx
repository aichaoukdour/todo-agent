"use client";

import { useState, type FormEvent } from "react";
import { authClient } from "../lib/auth-client";

export function AuthPanel() {
  const [mode, setMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);

    try {
      const result = mode === "sign-up"
        ? await authClient.signUp.email({ name: name.trim(), email: email.trim(), password })
        : await authClient.signIn.email({ email: email.trim(), password });

      if (result.error) setError(result.error.message ?? "Authentication failed.");
    } catch {
      setError("Could not reach the authentication service.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="auth-heading">
        <p className="auth-kicker">TODO AGENT</p>
        <h1 id="auth-heading">{mode === "sign-in" ? "Welcome back" : "Create your account"}</h1>
        <p className="auth-copy">Sign in to access your private tasks and assistant.</p>
        <form className="auth-form" onSubmit={submit}>
          {mode === "sign-up" && (
            <label>Name<input autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={80} /></label>
          )}
          <label>Email<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={254} /></label>
          <label>Password<input type="password" autoComplete={mode === "sign-up" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} required minLength={mode === "sign-up" ? 12 : 1} maxLength={128} /></label>
          {mode === "sign-up" && <p className="auth-hint">Use at least 12 characters.</p>}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button type="submit" disabled={busy}>{busy ? "Please wait…" : mode === "sign-in" ? "Sign in" : "Create account"}</button>
        </form>
        <p className="auth-switch">
          {mode === "sign-in" ? "New to Todo Agent?" : "Already have an account?"}{" "}
          <button type="button" onClick={() => { setError(""); setMode(mode === "sign-in" ? "sign-up" : "sign-in"); }}>
            {mode === "sign-in" ? "Create an account" : "Sign in"}
          </button>
        </p>
      </section>
    </main>
  );
}
