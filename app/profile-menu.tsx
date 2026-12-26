"use client";

import { useState, type FormEvent } from "react";
import { authClient } from "../lib/auth-client";

type ProfileMenuProps = {
  name: string;
  email: string;
};

export function ProfileMenu({ name: currentName, email }: ProfileMenuProps) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(currentName);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const updatedName = name.trim();
    if (!updatedName) {
      setMessage("Enter a name before saving.");
      return;
    }

    setBusy(true);
    setMessage("");
    try {
      const result = await authClient.updateUser({ name: updatedName });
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
            <button className="profile-save" type="submit" disabled={busy || name.trim() === currentName}>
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
