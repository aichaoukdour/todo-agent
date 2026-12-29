
import { APIError } from "groq-sdk";
import { APIError as OpenAIAPIError } from "openai";
import { getGroqRateLimitResponse } from "./groq-rate-limit.mjs";

/**
 * @param {unknown} error
 */
function getProvider(error) {
  if (
    error &&
    typeof error === "object" &&
    "provider" in error &&
    error.provider === "openrouter"
  ) {
    return "openrouter";
  }

  return "groq";
}

/**
 * @param {unknown} error
 * @param {string | undefined} turnId
 */
export function getAgentFailureLogRecord(error, turnId) {
  const provider = getProvider(error);
  const rateLimit =
    provider === "groq" ? getGroqRateLimitResponse(error) : null;

  if (rateLimit) {
    return {
      event: "agent.provider_failure",
      provider,
      providerStatus: rateLimit.status,
      classification:
        rateLimit.rateLimitType === "daily_quota"
          ? "daily_quota_exhausted"
          : "temporary_rate_limit",
      turnId: turnId ?? null,
    };
  }

  if (
    error instanceof APIError ||
    error instanceof OpenAIAPIError
  ) {
    return {
      event: "agent.provider_failure",
      provider,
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
 * @param {unknown} error
 * @param {string | undefined} turnId
 */
export function logAgentFailure(error, turnId) {
  const record = getAgentFailureLogRecord(error, turnId);
  const log =
    record.event === "agent.provider_failure"
      ? console.warn
      : console.error;

  log(JSON.stringify(record));
}
