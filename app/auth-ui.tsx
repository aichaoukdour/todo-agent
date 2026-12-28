import type { InputHTMLAttributes, ReactNode } from "react";

export function AuthField({
  label,
  id,
  ...inputProps
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  id: string;
}) {
  return (
    <label htmlFor={id}>
      {label}
      <input id={id} {...inputProps} />
    </label>
  );
}

export function AuthCard({
  headingId,
  title,
  children,
}: {
  headingId: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby={headingId}>
        <p className="auth-kicker">TODO AGENT</p>
        <h1 id={headingId}>{title}</h1>
        {children}
      </section>
    </main>
  );
}
