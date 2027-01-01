"use client";

import { useState, type FormEvent } from "react";
import { authClient } from "../lib/auth-client";
import { isValidIanaTimeZone } from "../lib/application-timezone.mjs";

type ProfileMenuProps = {
  name: string;
  email: string;
  timezone: string;
};

export function ProfileMenu({ name: currentName, email, timezone: currentTimezone }: ProfileMenuProps) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(currentName);
  const [timezone, setTimezone] = useState(currentTimezone);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const updatedName = name.trim();
    if (!updatedName) {
      setMessage("Enter a name before saving.");
      return;
    }
    const updatedTimezone = timezone.trim();
    if (!isValidIanaTimeZone(updatedTimezone)) {
      setMessage("Enter a valid IANA timezone, such as Africa/Casablanca.");
      return;
    }

    setBusy(true);
    setMessage("");
    try {
      const result = await authClient.updateUser({
        name: updatedName,
        timezone: updatedTimezone,
      });
      if (result.error) {
        setMessage(result.error.message ?? "Could not update your profile.");
      } else {
        setMessage("Profile saved.");
      }
    } catch {
      setMessage("Could not reach the account service.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    setMessage("");
    try {
      const result = await authClient.signOut();
      if (result.error) setMessage(result.error.message ?? "Could not sign out.");
    } catch {
      setMessage("Could not reach the account service.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="profile-menu">
      <button
        className="profile-trigger"
        type="button"
        aria-expanded={open}
        aria-controls="profile-panel"
        aria-label={`${currentName || email} profile menu`}
        onClick={() => { setOpen((value) => !value); setMessage(""); }}
      >
        <span className="profile-avatar" aria-hidden="true">{(currentName.trim()[0] || email[0] || "U").toUpperCase()}</span>
        <span className="profile-trigger-name">{currentName || email}</span>
        <span className="profile-chevron" aria-hidden="true">{open ? "⌃" : "⌄"}</span>
      </button>
      {open && (
        <section className="profile-panel" id="profile-panel" aria-label="Your profile">
          <p className="profile-panel-kicker">ACCOUNT PROFILE</p>
          <h2>{currentName || "Your profile"}</h2>
          <p className="profile-email">{email}</p>
          <form className="profile-form" onSubmit={saveProfile}>
            <label htmlFor="profile-name">Display name</label>
            <input
              id="profile-name"
              autoComplete="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={80}
              required
            />
            <label htmlFor="profile-timezone">Timezone</label>
            <input
              id="profile-timezone"
              value={timezone}
              onChange={(event) => setTimezone(event.target.value)}
              maxLength={64}
              placeholder="Africa/Casablanca"
              required
            />
            <p className="auth-hint">Use an IANA timezone, such as America/New_York.</p>
            <button className="profile-save" type="submit" disabled={busy || (name.trim() === currentName && timezone.trim() === currentTimezone)}>
              {busy ? "Working…" : "Save profile"}
            </button>
          </form>
          {message && <p className="profile-message" role="status">{message}</p>}
          <button className="profile-signout" type="button" onClick={() => void signOut()} disabled={busy}>
            <span aria-hidden="true">↪</span> Sign out
          </button>
        </section>
      )}
    </div>
  );
}
