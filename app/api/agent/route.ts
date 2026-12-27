import { NextResponse } from "next/server";
import { ZodError, z } from "zod";
import { runAgent } from "../../../lib/agent";
import { consumeAgentRequest } from "../../../lib/agent-rate-limit";
import { confirmDelete } from "../../../lib/tools";
import { getSessionUser } from "../../../lib/session";

export const dynamic = "force-dynamic";

const RequestBody = z
  .object({
    messages: z
      .array(
        z
          .object({
            role: z.enum(["user", "assistant"]),
            content: z.string().trim().min(1).max(2000),
          })
          .strict()
      )
      .max(12)
      .default([]),
    confirmationToken: z.string().uuid().optional(),
  })
  .strict();

export async function POST(request: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Sign in to use the task assistant." }, { status: 401 });
    }

    const body = RequestBody.parse(await request.json());

    if (body.confirmationToken) {
      const deleted = await confirmDelete(user.id, body.confirmationToken);
      if (!deleted) {
        return NextResponse.json(
          { error: "This delete confirmation expired or is no longer valid." },
          { status: 410 }
        );
      }
      return NextResponse.json({
        message: `Deleted "${deleted.title}".`,
      });
    }

    if (body.messages.length === 0 || body.messages.at(-1)?.role !== "user") {
      return NextResponse.json(
        { error: "A user message is required." },
        { status: 400 }
      );
    }

    const rateLimit = await consumeAgentRequest(user.id);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many assistant requests. Please try again later." },
        {
          status: 429,
          headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
        }
      );
    }

    const result = await runAgent(user.id, user.timezone, body.messages);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: "Invalid request", details: error.issues },
        { status: 400 }
      );
    }
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
    }

    console.error(error);
    return NextResponse.json(
      { error: "Could not run the agent. Please try again." },
      { status: 500 }
    );
  }
}
