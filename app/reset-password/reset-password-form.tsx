"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { authClient } from "../../lib/auth-client";
import { AuthCard, AuthField } from "../auth-ui";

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
    <AuthCard headingId="reset-heading" title="Choose a new password">
      {done ? (
        <>
          <p className="auth-copy">Your password has been reset. You can sign in with it now.</p>
          <Link className="auth-link" href="/">Back to sign in</Link>
        </>
      ) : (
        <form className="auth-form" onSubmit={submit}>
          <AuthField
            id="reset-password"
            label="New password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
            minLength={12}
            maxLength={128}
          />
          <AuthField
            id="reset-confirm-password"
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            required
            minLength={12}
            maxLength={128}
          />
          <p className="auth-hint">Use at least 12 characters. The link expires after one hour.</p>
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button type="submit" disabled={busy || invalid}>
            {busy ? "Please wait..." : "Reset password"}
          </button>
        </form>
      )}
    </AuthCard>
  );
}
