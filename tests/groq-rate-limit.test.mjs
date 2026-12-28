import assert from "node:assert/strict";
import test from "node:test";
import { RateLimitError } from "groq-sdk";
import { getAgentErrorMessage } from "../lib/agent-error-messages.mjs";
import { getGroqRateLimitResponse } from "../lib/groq-rate-limit.mjs";

test("identifies Groq daily quota exhaustion separately", () => {
  const error = new RateLimitError(
    429,
    {
      error: {
        message: "Rate limit reached on requests per day (RPD).",
        type: "requests",
        code: "rate_limit_exceeded",
      },
    },
    undefined,
    new Headers()
  );

  assert.deepEqual(getGroqRateLimitResponse(error), {
    status: 429,
    rateLimitType: "daily_quota",
    code: "GROQ_DAILY_QUOTA_EXCEEDED",
    error: getAgentErrorMessage(429, "GROQ_DAILY_QUOTA_EXCEEDED"),
  });
});

test("identifies temporary Groq rate limits and forwards a valid retry delay", () => {
  const error = new RateLimitError(
    429,
    { error: { message: "Rate limit reached for requests per minute (RPM)." } },
    undefined,
    new Headers({ "retry-after": "30" })
  );

  assert.deepEqual(getGroqRateLimitResponse(error), {
    status: 429,
    rateLimitType: "temporary",
    code: "GROQ_RATE_LIMITED",
    error: getAgentErrorMessage(429, "GROQ_RATE_LIMITED"),
    retryAfter: "30",
  });
});

test("does not classify non-rate-limit errors as Groq throttling", () => {
  assert.equal(getGroqRateLimitResponse(new Error("database unavailable")), null);
});
