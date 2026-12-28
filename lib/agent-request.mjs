import { z } from "zod";

const conversationId = z.string().uuid();
const confirmationToken = z.string().uuid();

export const agentRequestBodySchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("message"),
      conversationId,
      requestId: z.string().uuid(),
      content: z.string().trim().min(1).max(2000),
    })
    .strict(),
  z
    .object({
      action: z.literal("confirm_delete"),
      conversationId,
      confirmationToken,
    })
    .strict(),
  z
    .object({
      action: z.literal("cancel_delete"),
      conversationId,
      confirmationToken,
    })
    .strict(),
]);
