import { RateLimitError } from "groq-sdk";
import { getAgentErrorMessage } from "./agent-error-messages.mjs";

const dailyQuotaPattern =
  /\bRPD\b|requests?\s+per\s+day|daily.{0,40}(?:quota|limit)|(?:quota|limit).{0,40}daily/i;

/**
 * @param {unknown} error
 * @returns {{
 *   status: 429,
 *   rateLimitType: "daily_quota" | "temporary",
 *   code: "GROQ_DAILY_QUOTA_EXCEEDED" | "GROQ_RATE_LIMITED",
 *   error: string,
 *   retryAfter?: string
 * } | null}
 */
export function getGroqRateLimitResponse(error) {
  if (!(error instanceof RateLimitError)) return null;

  const providerDetails = JSON.stringify(error.error);
  const isDailyQuota = dailyQuotaPattern.test(
    `${error.message} ${providerDetails ?? ""}`
  );
  const retryAfter = error.headers?.get("retry-after")?.trim();
  const validRetryAfter =
    retryAfter && /^\d+$/.test(retryAfter) && Number(retryAfter) > 0
      ? retryAfter
      : undefined;

  return {
    status: 429,
    rateLimitType: isDailyQuota ? "daily_quota" : "temporary",
    code: isDailyQuota ? "GROQ_DAILY_QUOTA_EXCEEDED" : "GROQ_RATE_LIMITED",
    error: getAgentErrorMessage(
      429,
      isDailyQuota ? "GROQ_DAILY_QUOTA_EXCEEDED" : "GROQ_RATE_LIMITED"
    ),
    ...(validRetryAfter ? { retryAfter: validRetryAfter } : {}),
  };
}
