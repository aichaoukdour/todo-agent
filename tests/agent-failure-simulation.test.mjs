import assert from "node:assert/strict";
import test from "node:test";
import { APIError } from "groq-sdk";
import { getAgentErrorMessage } from "../lib/agent-error-messages.mjs";
import {
  getAgentFailureOutcome,
  persistAgentFailure,
} from "../lib/agent-failure-response.mjs";
import { persistAgentToolResult } from "../lib/agent-partial-completion.mjs";
import { getGroqDevelopmentSimulationError } from "../lib/groq-dev-simulation.mjs";

const cases = [
  {
    name: "daily quota exhaustion",
    mode: "daily_quota",
    status: 429,
    code: "GROQ_DAILY_QUOTA_EXCEEDED",
    rateLimitType: "daily_quota",
    uiMessageCode: "GROQ_DAILY_QUOTA_EXCEEDED",
  },
  {
    name: "temporary rate limiting",
    mode: "temporary_rate_limit",
    status: 429,
    code: "GROQ_RATE_LIMITED",
    rateLimitType: "temporary",
    uiMessageCode: "GROQ_RATE_LIMITED",
    retryAfter: "30",
  },
  {
    name: "unexpected Groq error",
    mode: "provider_error",
    status: 500,
    body: { error: "Could not run the agent. Please try again." },
    uiMessageCode: undefined,
  },
];

for (const scenario of cases) {
  test(`simulates ${scenario.name} response and failed-turn persistence`, async () => {
    const simulatedError = getGroqDevelopmentSimulationError(
      scenario.mode,
      "development"
    );
    assert.ok(simulatedError);
    const outcome = getAgentFailureOutcome(simulatedError, []);
    const persisted = [];

    assert.equal(outcome.status, scenario.status);
    if (scenario.code) {
      assert.deepEqual(outcome.body, {
        error: getAgentErrorMessage(429, scenario.code),
        code: scenario.code,
        rateLimitType: scenario.rateLimitType,
      });
    } else {
      assert.deepEqual(outcome.body, scenario.body);
      assert.doesNotMatch(outcome.failureMessage, /Simulated provider error/);
    }
    if (scenario.retryAfter) {
      assert.deepEqual(outcome.headers, { "Retry-After": scenario.retryAfter });
    }

    const uiMessage = getAgentErrorMessage(
      outcome.status,
      scenario.uiMessageCode,
      outcome.body.error
    );
    if (scenario.uiMessageCode) {
      assert.match(uiMessage, /temporarily unavailable/);
      if (scenario.rateLimitType === "daily_quota") {
        assert.match(uiMessage, /daily Groq quota/);
      } else {
        assert.match(uiMessage, /provider rate limiting/);
      }
    } else {
      assert.match(uiMessage, /AI assistant is temporarily unavailable/);
      assert.doesNotMatch(uiMessage, /Private provider response/);
    }

    await persistAgentFailure(outcome, "turn-failed-1", async (turnId, message) => {
      persisted.push({ turnId, message });
    });
    assert.deepEqual(persisted, [
      { turnId: "turn-failed-1", message: outcome.failureMessage },
    ]);
  });
}

test("never activates a simulation outside development and defaults to off", () => {
  for (const mode of cases.map(({ mode }) => mode)) {
    assert.equal(getGroqDevelopmentSimulationError(mode, "production"), null);
    assert.equal(getGroqDevelopmentSimulationError(mode, "test"), null);
  }
  assert.equal(getGroqDevelopmentSimulationError(undefined, "development"), null);
  assert.equal(getGroqDevelopmentSimulationError("off", "development"), null);
});

test("rejects misspelled development modes instead of making a real provider call", () => {
  assert.throws(
    () => getGroqDevelopmentSimulationError("daily_quotaa", "development"),
    /GROQ_DEV_SIMULATION/
  );
});

test("keeps a successful task result when a later Groq call fails", async () => {
  const toolResult = { id: "task-13", title: "Buy a notebook" };
  const persistedToolResults = [];
  const completedMutations = [];
  const order = [];

  await persistAgentToolResult(
    "call-13",
    "add_task",
    toolResult,
    async (event) => {
      persistedToolResults.push(event);
      order.push("persist");
    },
    (mutation) => {
      completedMutations.push(mutation);
      order.push("capture");
    }
  );

  const outcome = getAgentFailureOutcome(
    new APIError(
      503,
      { error: { message: "Later model call failed" } },
      "Later model call failed",
      new Headers()
    ),
    completedMutations
  );
  const failedTurn = [];
  await persistAgentFailure(outcome, "turn-partial-1", async (turnId, message) => {
    failedTurn.push({ turnId, message });
  });

  assert.deepEqual(persistedToolResults, [
    {
      role: "tool",
      tool_call_id: "call-13",
      content: JSON.stringify(toolResult),
    },
  ]);
  assert.deepEqual(order, ["persist", "capture"]);
  assert.equal(outcome.status, 500);
  assert.match(failedTurn[0].message, /added "Buy a notebook" \(task ID task-13\)/);
  assert.match(failedTurn[0].message, /will not be automatically repeated/);
  assert.doesNotMatch(failedTurn[0].message, /Later model call failed/);
});
