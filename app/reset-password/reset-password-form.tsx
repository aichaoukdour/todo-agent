"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { authClient } from "../../lib/auth-client";

export function ResetPasswordForm({ token, invalid }: { token: string; invalid: boolean }) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState(invalid ? "This reset link is invalid or expired. Request a new one." : "");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    if (!token) {
      setError("This reset link is missing its token. Request a new one.");
      return;
    }

    setBusy(true);
    try {
      const result = await authClient.resetPassword({ newPassword: password, token });
      if (result.error) setError(result.error.message ?? "Could not reset your password.");
      else setDone(true);
    } catch {
      setError("Could not reach the authentication service.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="reset-heading">
        <p className="auth-kicker">TODO AGENT</p>
        <h1 id="reset-heading">Choose a new password</h1>
        {done ? (
          <>
            <p className="auth-copy">Your password has been reset. You can sign in with it now.</p>
            <Link className="auth-link" href="/">Back to sign in</Link>
          </>
        ) : (
          <form className="auth-form" onSubmit={submit}>
            <label>New password<input type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={12} maxLength={128} /></label>
            <label>Confirm new password<input type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required minLength={12} maxLength={128} /></label>
            <p className="auth-hint">Use at least 12 characters. The link expires after one hour.</p>
            {error && <p className="auth-error" role="alert">{error}</p>}
            <button type="submit" disabled={busy || invalid}>{busy ? "Please wait..." : "Reset password"}</button>
          </form>
        )}
      </section>
    </main>
  );
}
