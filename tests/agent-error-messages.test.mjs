import assert from "node:assert/strict";
import test from "node:test";
import { getAgentErrorMessage } from "../lib/agent-error-messages.mjs";

test("shows a clear daily quota message without exposing provider details", () => {
  const message = getAgentErrorMessage(
    429,
    "GROQ_DAILY_QUOTA_EXCEEDED",
    "Raw Groq response with internal details"
  );

  assert.match(message, /AI assistant is temporarily unavailable/);
  assert.match(message, /daily Groq quota has been reached/);
  assert.match(message, /conversation and tasks remain available/);
  assert.match(message, /starting another request/);
  assert.doesNotMatch(message, /Raw Groq response/);
});

test("shows temporary provider throttling separately", () => {
  const message = getAgentErrorMessage(429, "GROQ_RATE_LIMITED");

  assert.match(message, /temporarily unavailable due to provider rate limiting/);
  assert.match(message, /Please wait for the limit to clear/);
});

test("uses a generic safe message for server errors instead of response details", () => {
  const message = getAgentErrorMessage(
    500,
    undefined,
    "Raw provider response and stack trace"
  );

  assert.match(message, /AI assistant is temporarily unavailable/);
  assert.doesNotMatch(message, /Raw provider response|stack trace/);
});

test("keeps safe route messages for non-provider client errors", () => {
  assert.equal(
    getAgentErrorMessage(409, undefined, "This request was already completed."),
    "This request was already completed."
  );
});

test("explains an interrupted turn without suggesting it will be replayed", () => {
  const message = getAgentErrorMessage(
    409,
    "AGENT_TURN_INTERRUPTED",
    "Internal recovery detail"
  );

  assert.match(message, /request was interrupted/);
  assert.match(message, /Task changes may already have been saved/);
  assert.doesNotMatch(message, /Internal recovery detail/);
});
