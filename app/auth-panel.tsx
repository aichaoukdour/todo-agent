"use client";

import { useState, type FormEvent } from "react";
import { authClient } from "../lib/auth-client";
import { DEFAULT_APPLICATION_TIME_ZONE } from "../lib/application-timezone.mjs";

type AuthMode = "sign-in" | "sign-up" | "reset";

export function AuthPanel() {
  const [mode, setMode] = useState<AuthMode>("sign-in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setBusy(true);

    try {
      if (mode === "sign-up") {
        const result = await authClient.signUp.email({
          name: name.trim(),
          email: email.trim(),
          password,
          timezone:
            Intl.DateTimeFormat().resolvedOptions().timeZone ||
            DEFAULT_APPLICATION_TIME_ZONE,
          callbackURL: window.location.origin,
        });
        if (result.error) setError(result.error.message ?? "Could not create your account.");
        else setNotice("Check your email and follow the verification link before signing in.");
      } else if (mode === "reset") {
        const result = await authClient.requestPasswordReset({
          email: email.trim(),
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (result.error) setError(result.error.message ?? "Could not request a reset link.");
        else setNotice("If an account exists for that email, a reset link has been sent.");
      } else {
        const result = await authClient.signIn.email({ email: email.trim(), password });
        if (result.error?.code === "EMAIL_NOT_VERIFIED") {
          setNotice("Verify your email first. We sent another verification link.");
        } else if (result.error) {
          setError(result.error.message ?? "Authentication failed.");
        }
      }
    } catch {
      setError("Could not reach the authentication service.");
    } finally {
      setBusy(false);
    }
  }

  const title = mode === "sign-in" ? "Welcome back" : mode === "sign-up" ? "Create your account" : "Reset your password";

  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="auth-heading">
        <p className="auth-kicker">TODO AGENT</p>
        <h1 id="auth-heading">{title}</h1>
        <p className="auth-copy">Sign in to access your private tasks and assistant.</p>
        <form className="auth-form" onSubmit={submit}>
          {mode === "sign-up" && (
            <label>Name<input autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={80} /></label>
          )}
          <label>Email<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={254} /></label>
          {mode !== "reset" && (
            <label>Password<input type="password" autoComplete={mode === "sign-up" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} required minLength={mode === "sign-up" ? 12 : 1} maxLength={128} /></label>
          )}
          {mode === "sign-up" && <p className="auth-hint">Use at least 12 characters.</p>}
          {error && <p className="auth-error" role="alert">{error}</p>}
          {notice && <p className="auth-hint" role="status">{notice}</p>}
          <button type="submit" disabled={busy}>
            {busy ? "Please wait..." : mode === "sign-in" ? "Sign in" : mode === "sign-up" ? "Create account" : "Send reset link"}
          </button>
        </form>
        <p className="auth-switch">
          {mode === "sign-up" ? "Already have an account?" : "Need to sign in?"}{" "}
          <button type="button" onClick={() => { setError(""); setNotice(""); setMode("sign-in"); }}>Sign in</button>
        </p>
        {mode === "sign-in" && <p className="auth-switch"><button type="button" onClick={() => { setError(""); setNotice(""); setMode("reset"); }}>Forgot password?</button></p>}
        {mode === "sign-in" && <p className="auth-switch">New to Todo Agent? <button type="button" onClick={() => { setError(""); setNotice(""); setMode("sign-up"); }}>Create an account</button></p>}
      </section>
    </main>
  );
}
