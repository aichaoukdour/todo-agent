import assert from "node:assert/strict";
import { test } from "node:test";
import { createAgentCompletion } from "../lib/agent-provider.mjs";

test("uses Groq when the primary provider succeeds", async () => {
  const controller = new AbortController();
  let openRouterCalled = false;

  const response = { choices: [{ message: { content: "Hello" } }] };

  const result = await createAgentCompletion({
    groqRequest: { model: "groq-model" },
    createOpenRouterRequest: (model) => ({ model }),
    getGroqCompletion: async () => response,
    getOpenRouterCompletion: async () => {
      openRouterCalled = true;
      return {};
    },
    getOpenRouterModel: () => "openrouter-model",
    signal: controller.signal,
  });

  assert.equal(result, response);
  assert.equal(openRouterCalled, false);
});




test("falls back to OpenRouter when Groq returns 429", async () => {
  const controller = new AbortController();
  let openRouterRequest;
  let openRouterCalled = false;

  const groqError = Object.assign(new Error("Rate limited"), {
    status: 429,
  });

  const response = { choices: [{ message: { content: "Fallback response" } }] };

  const result = await createAgentCompletion({
    groqRequest: { model: "groq-model" },
    createOpenRouterRequest: (model) => ({ model }),
    getGroqCompletion: async () => {
      throw groqError;
    },
    getOpenRouterCompletion: async (request) => {
      openRouterCalled = true;
      openRouterRequest = request;
      return response;
    },
    getOpenRouterModel: () => "openrouter-model",
    signal: controller.signal,
  });

  assert.equal(openRouterCalled, true);
  assert.deepEqual(openRouterRequest, { model: "openrouter-model" });
  assert.equal(result, response);
});


test("does not fall back when Groq returns 400", async () => {
  const controller = new AbortController();
  let openRouterCalled = false;

  const groqError = Object.assign(new Error("Bad request"), {
    status: 400,
  });

  await assert.rejects(
    createAgentCompletion({
      groqRequest: { model: "groq-model" },
      createOpenRouterRequest: (model) => ({ model }),
      getGroqCompletion: async () => {
        throw groqError;
      },
      getOpenRouterCompletion: async () => {
        openRouterCalled = true;
        return {};
      },
      getOpenRouterModel: () => "openrouter-model",
      signal: controller.signal,
    }),
    (error) => error === groqError
  );

  assert.equal(openRouterCalled, false);
});


test("marks OpenRouter errors with the openrouter provider", async () => {
  const controller = new AbortController();

  const openRouterError = Object.assign(
    new Error("OpenRouter unavailable"),
    { status: 503 }
  );

  await assert.rejects(
    createAgentCompletion({
      groqRequest: { model: "groq-model" },
      createOpenRouterRequest: (model) => ({ model }),
      getGroqCompletion: async () => {
        throw Object.assign(new Error("Groq unavailable"), {
          status: 429,
        });
      },
      getOpenRouterCompletion: async () => {
        throw openRouterError;
      },
      getOpenRouterModel: () => "openrouter-model",
      signal: controller.signal,
    }),
    (error) => {
      assert.equal(error, openRouterError);
      assert.equal(error.provider, "openrouter");
      return true;
    }
  );
});

test("falls back for Groq 408 and 503 errors", async (t) => {
  for (const status of [408, 503]) {
    await t.test(`falls back for status ${status}`, async () => {
      const controller = new AbortController();
      let openRouterCalled = false;

      const result = await createAgentCompletion({
        groqRequest: { model: "groq-model" },
        createOpenRouterRequest: (model) => ({ model }),
        getGroqCompletion: async () => {
          throw Object.assign(new Error("Groq error"), { status });
        },
        getOpenRouterCompletion: async () => {
          openRouterCalled = true;
          return { ok: true };
        },
        getOpenRouterModel: () => "openrouter-model",
        signal: controller.signal,
      });

      assert.equal(openRouterCalled, true);
      assert.deepEqual(result, { ok: true });
    });
  }
});