import "server-only";
import Groq from "groq-sdk";
import OpenAI from "openai";

let groqClient: Groq | undefined;
let openRouterClient: OpenAI | undefined;

export function getGroqClient(): Groq {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("Missing GROQ_API_KEY");

  groqClient ??= new Groq({ apiKey });
  return groqClient;
}

export function getOpenRouterClient(): OpenAI {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error("Missing OPENROUTER_API_KEY");

  openRouterClient ??= new OpenAI({
    apiKey,
    baseURL: "https://openrouter.ai/api/v1",
  });

  return openRouterClient;
}

export const getModel = () =>
  process.env.GROQ_MODEL || "openai/gpt-oss-120b";

export const getOpenRouterModel = () => {
  const model = process.env.OPENROUTER_MODEL;
  if (!model) throw new Error("Missing OPENROUTER_MODEL");
  return model;
};