import "server-only";
import Groq from "groq-sdk";

export type LLMProvider = "groq" | "gemini" | "ollama";

const providerNames: LLMProvider[] = ["groq", "gemini", "ollama"];

export function getLLMProvider(): LLMProvider {
  const configured = process.env.LLM_PROVIDER ?? "groq";
  if (!providerNames.includes(configured as LLMProvider)) {
    throw new Error("LLM_PROVIDER must be groq, gemini, or ollama");
  }
  if (configured !== "groq") {
    throw new Error("This MVP currently supports the Groq provider only");
  }
  return configured;
}

export const getModel = () => process.env.GROQ_MODEL || "openai/gpt-oss-120b";

let client: Groq | undefined;

export function getGroqClient(): Groq {
  getLLMProvider();
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("Missing GROQ_API_KEY in .env.local");
  client ??= new Groq({ apiKey });
  return client;
}
