import { APIConnectionError } from "groq-sdk";

export function shouldFallbackToOpenRouter(error) {
  if (!error || typeof error !== "object") return false;

  if (error instanceof APIConnectionError) return true;

  const status = "status" in error ? error.status : undefined;

  return (
    status === 408 ||
    status === 429 ||
    (typeof status === "number" && status >= 500)
  );
}

export async function createAgentCompletion({
  groqRequest,
  createOpenRouterRequest,
  getGroqCompletion,
  getOpenRouterCompletion,
  getOpenRouterModel,
  signal,
}) {
  try {
    const response = await getGroqCompletion(groqRequest, { signal });
    console.info("[agent provider] Groq");
    return response;
  } catch (error) {
    signal.throwIfAborted();

    if (!shouldFallbackToOpenRouter(error)) {
      throw error;
    }

    const model = getOpenRouterModel();

    console.info("[agent provider] Groq failed; switching to OpenRouter", {
      status:
        error && typeof error === "object" && "status" in error
          ? error.status
          : undefined,
      model,
    });

    try {
      const response = await getOpenRouterCompletion(
        createOpenRouterRequest(model),
        { signal }
      );

      console.info("[agent provider] OpenRouter");
      return response;
    } catch (fallbackError) {
      if (fallbackError && typeof fallbackError === "object") {
        Object.defineProperty(fallbackError, "provider", {
          value: "openrouter",
          configurable: true,
        });
      }

      throw fallbackError;
    }
  }
}