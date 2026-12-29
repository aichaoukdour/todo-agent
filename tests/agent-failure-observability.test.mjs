
import assert from "node:assert/strict";
import test from "node:test";
import { APIError, RateLimitError } from "groq-sdk";
import { APIError as OpenAIAPIError } from "openai";
import { getAgentFailureLogRecord } from "../lib/agent-failure-observability.mjs";

test("classifies daily quota failures separately and records the turn ID", () => {
  const error = new RateLimitError(
    429,
    { error: { message: "Daily quota hit; sensitive provider details" } },
    "Sensitive provider message",
    new Headers()
  );

  const record = getAgentFailureLogRecord(error, "turn-123");

  assert.deepEqual(record, {
    event: "agent.provider_failure",
    provider: "groq",
    providerStatus: 429,
    classification: "daily_quota_exhausted",
    turnId: "turn-123",
  });
  assert.doesNotMatch(JSON.stringify(record), /Sensitive|quota hit/i);
});

test("classifies temporary provider throttling separately from daily quota", () => {
  const error = new RateLimitError(
    429,
    { error: { message: "Requests per minute limit reached" } },
    undefined,
    new Headers()
  );

  assert.deepEqual(getAgentFailureLogRecord(error, "turn-temp"), {
    event: "agent.provider_failure",
    provider: "groq",
    providerStatus: 429,
    classification: "temporary_rate_limit",
    turnId: "turn-temp",
  });
});

test("classifies other provider errors without logging their messages", () => {
  const error = new APIError(
    503,
    { error: { message: "Private provider response" } },
    "Private request details",
    new Headers()
  );

  const record = getAgentFailureLogRecord(error, "turn-456");

  assert.deepEqual(record, {
    event: "agent.provider_failure",
    provider: "groq",
    providerStatus: 503,
    classification: "provider_error",
    turnId: "turn-456",
  });
  assert.doesNotMatch(JSON.stringify(record), /Private/);
});

test("classifies OpenRouter API errors as provider failures", () => {
  const error = new OpenAIAPIError(
    502,
    { error: { message: "Private OpenRouter response" } },
    "Private request details",
    new Headers()
  );

  error.provider = "openrouter";

  const record = getAgentFailureLogRecord(error, "turn-openrouter");

  assert.deepEqual(record, {
    event: "agent.provider_failure",
    provider: "openrouter",
    providerStatus: 502,
    classification: "provider_error",
    turnId: "turn-openrouter",
  });

  assert.doesNotMatch(JSON.stringify(record), /Private/);
});

test("classifies application errors without logging exception details", () => {
  const record = getAgentFailureLogRecord(
    new Error("Database URL contains a sensitive credential"),
    "turn-789"
  );

  assert.deepEqual(record, {
    event: "agent.application_failure",
    classification: "application_error",
    turnId: "turn-789",
  });
  assert.doesNotMatch(JSON.stringify(record), /sensitive credential|Database URL/);
});
