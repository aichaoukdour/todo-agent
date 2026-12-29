
import { formatPartialTaskFailure } from "./agent-partial-completion.mjs";
import { getGroqRateLimitResponse } from "./groq-rate-limit.mjs";

/**
 * @param {unknown} error
 */
function isOpenRouterError(error) {
  return (
    error !== null &&
    typeof error === "object" &&
    "provider" in error &&
    error.provider === "openrouter"
  );
}

/**
 * @param {unknown} error
 * @param {import("./agent-partial-completion.mjs").CompletedTaskMutation[]} mutations
 */
export function getAgentFailureOutcome(error, mutations) {
  const openRouterError = isOpenRouterError(error);
  const rateLimit = openRouterError
    ? null
    : getGroqRateLimitResponse(error);

  const failureMessage = formatPartialTaskFailure(
    mutations,
    rateLimit?.error ?? "The AI assistant could not finish that request."
  );

  if (!rateLimit) {
    return {
      status: 500,
      body: { error: "Could not run the agent. Please try again." },
      failureMessage,
      headers: undefined,
    };
  }

  return {
    status: rateLimit.status,
    body: {
      error: failureMessage,
      code: rateLimit.code,
      rateLimitType: rateLimit.rateLimitType,
    },
    failureMessage,
    headers: rateLimit.retryAfter
      ? { "Retry-After": rateLimit.retryAfter }
      : undefined,
  };
}

/**
 * @param {ReturnType<typeof getAgentFailureOutcome>} outcome
 * @param {string | undefined} turnId
 * @param {(turnId: string, message: string) => Promise<void>} persistFailure
 */
export async function persistAgentFailure(outcome, turnId, persistFailure) {
  if (turnId) await persistFailure(turnId, outcome.failureMessage);
}
