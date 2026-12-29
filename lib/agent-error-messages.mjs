
const messages = {
  GROQ_DAILY_QUOTA_EXCEEDED:
    "The AI assistant is temporarily unavailable because its daily Groq quota has been reached. Your conversation and tasks remain available; check for task changes before starting another request.",

  GROQ_RATE_LIMITED:
    "The AI assistant is temporarily unavailable due to provider rate limiting. Please wait for the limit to clear. Your conversation and tasks remain available; check for task changes before starting another request.",
  AGENT_RATE_LIMITED:
    "Too many assistant requests were sent for this account. Please wait before trying again. Your conversation and tasks remain available.",

  AGENT_TURN_INTERRUPTED:
    "This agent request was interrupted. Task changes may already have been saved; check your tasks before trying again.",
};

/**
 * @param {number} status
 * @param {string | undefined} code
 * @param {string} [fallbackMessage]
 */
export function getAgentErrorMessage(status, code, fallbackMessage) {
  if (code && Object.hasOwn(messages, code)) {
    return messages[/** @type {keyof typeof messages} */ (code)];
  }

  if (status === 429) {
    return "The AI assistant is temporarily unavailable due to provider rate limiting. Please wait before trying again. Your conversation and tasks remain available; check for task changes before starting another request.";
  }

  if (status >= 500) {
    return "The AI assistant is temporarily unavailable. Your saved conversation and tasks remain available; check for task changes before starting another request.";
  }

  return fallbackMessage ?? "The assistant request could not be completed.";
}
