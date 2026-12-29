import "server-only";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { z } from "zod";
import { DEFAULT_APPLICATION_TIME_ZONE, isValidIanaTimeZone } from "./application-timezone.mjs";
import { getPool } from "./db";
import { sendEmail } from "./email";

const secret = process.env.BETTER_AUTH_SECRET;

if (!secret || secret.length < 32) {
  throw new Error("Set BETTER_AUTH_SECRET to a random value of at least 32 characters.");
}

const configuredBaseURL = process.env.BETTER_AUTH_URL?.trim();

function getAuthBaseURL(): string {
  if (!configuredBaseURL) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("Set BETTER_AUTH_URL to the public HTTPS origin in production.");
    }
    return "http://localhost:3000";
  }

  let parsedURL: URL;
  try {
    parsedURL = new URL(configuredBaseURL);
  } catch {
    throw new Error("BETTER_AUTH_URL must be a valid absolute URL.");
  }

  const isProduction = process.env.NODE_ENV === "production";

  if (parsedURL.protocol !== "https:" && (isProduction || parsedURL.protocol !== "http:")) {
    throw new Error(
      isProduction
        ? "BETTER_AUTH_URL must use HTTPS in production."
        : "BETTER_AUTH_URL must use HTTP or HTTPS.",
    );
  }

  return parsedURL.origin;
}

export const authOptions = {
  database: getPool(),
  secret,
  baseURL: getAuthBaseURL(),
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    minPasswordLength: 12,
    maxPasswordLength: 128,
    resetPasswordTokenExpiresIn: 60 * 60,
    sendResetPassword: async ({ user, url }) => {
      await sendEmail({
        to: user.email,
        subject: "Reset your Todo Agent password",
        text: `We received a request to reset your Todo Agent password. Use this link within one hour:\n\n${url}\n\nIf you did not request this, you can ignore this email.`,
      });
    },
  },
  user: {
    additionalFields: {
      timezone: {
        type: "string",
        required: true,
        defaultValue: DEFAULT_APPLICATION_TIME_ZONE,
        validator: {
          input: z.string().refine(isValidIanaTimeZone, "Enter a valid IANA timezone."),
          output: z.string().refine(isValidIanaTimeZone, "Stored timezone is invalid."),
        },
      },
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true,
    autoSignInAfterVerification: true,
    expiresIn: 60 * 60,
    sendVerificationEmail: async ({ user, url }) => {
      await sendEmail({
        to: user.email,
        subject: "Verify your Todo Agent email",
        text: `Verify your email address to finish setting up Todo Agent. This link expires in one hour:\n\n${url}\n\nIf you did not create this account, you can ignore this email.`,
      });
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
  },
  rateLimit: {
    enabled: true,
  },
  advanced: {
    useSecureCookies: process.env.NODE_ENV === "production",
    defaultCookieAttributes: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    },
  },
} satisfies BetterAuthOptions;

export const auth = betterAuth(authOptions);
