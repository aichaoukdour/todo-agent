import { APIError, RateLimitError } from "groq-sdk";

const simulationModes = [
  "daily_quota",
  "temporary_rate_limit",
  "provider_error",
];

/**
 * @param {string | undefined} mode
 * @param {string | undefined} nodeEnv
 * @returns {APIError | null}
 */
export function getGroqDevelopmentSimulationError(mode, nodeEnv) {
  if (nodeEnv !== "development" || !mode || mode === "off") return null;

  switch (mode) {
    case "daily_quota":
      return new RateLimitError(
        429,
        { error: { message: "Daily requests per day (RPD) quota reached." } },
        undefined,
        new Headers()
      );
    case "temporary_rate_limit":
      return new RateLimitError(
        429,
        { error: { message: "Requests per minute (RPM) limit reached." } },
        undefined,
        new Headers({ "retry-after": "30" })
      );
    case "provider_error":
      return new APIError(
        503,
        { error: { message: "Simulated provider error." } },
        "Simulated provider error.",
        new Headers()
      );
    default:
      throw new Error(
        `GROQ_DEV_SIMULATION must be off or one of: ${simulationModes.join(", ")}.`
      );
  }
}
