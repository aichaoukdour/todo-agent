import "server-only";
import { betterAuth } from "better-auth";
import { getPool } from "./db";

const secret = process.env.BETTER_AUTH_SECRET;

if (!secret || secret.length < 32) {
  throw new Error("Set BETTER_AUTH_SECRET to a random value of at least 32 characters.");
}

export const auth = betterAuth({
  database: getPool(),
  secret,
  baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 12,
    maxPasswordLength: 128,
    resetPasswordTokenExpiresIn: 60 * 60,
    sendResetPassword: async ({ user, url }) => {
      const apiKey = process.env.RESEND_API_KEY;
      const from = process.env.RESET_EMAIL_FROM;
      if (!apiKey || !from) {
        throw new Error("Password reset email is not configured. Set RESEND_API_KEY and RESET_EMAIL_FROM.");
      }

      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from,
          to: [user.email],
          subject: "Reset your Todo Agent password",
          text: `We received a request to reset your Todo Agent password. Use this link within one hour:\n\n${url}\n\nIf you did not request this, you can ignore this email.`,
        }),
      });

      if (!response.ok) {
        throw new Error(`Password reset email could not be sent (Resend returned ${response.status}).`);
      }
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
  },
  rateLimit: {
    enabled: true,
  },
});
