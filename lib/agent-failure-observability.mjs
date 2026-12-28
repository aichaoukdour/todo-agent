import { APIError } from "groq-sdk";
import { getGroqRateLimitResponse } from "./groq-rate-limit.mjs";

/**
 * @param {unknown} error
 * @param {string | undefined} turnId
 */
export function getAgentFailureLogRecord(error, turnId) {
  const rateLimit = getGroqRateLimitResponse(error);
  if (rateLimit) {
    return {
      event: "agent.provider_failure",
      provider: "groq",
      providerStatus: rateLimit.status,
      classification:
        rateLimit.rateLimitType === "daily_quota"
          ? "daily_quota_exhausted"
          : "temporary_rate_limit",
      turnId: turnId ?? null,
    };
  }

  if (error instanceof APIError) {
    return {
      event: "agent.provider_failure",
      provider: "groq",
      providerStatus: error.status ?? null,
      classification: "provider_error",
      turnId: turnId ?? null,
    };
  }

  return {
    event: "agent.application_failure",
    classification: "application_error",
    turnId: turnId ?? null,
  };
}

/**
 * Logs only structured diagnostics; never serialize the exception itself.
 * @param {unknown} error
 * @param {string | undefined} turnId
 */
export function logAgentFailure(error, turnId) {
  const record = getAgentFailureLogRecord(error, turnId);
  const log = record.event === "agent.provider_failure" ? console.warn : console.error;
  log(JSON.stringify(record));
}
