import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { runAgent } from "../../../lib/agent";
import { consumeAgentRequest } from "../../../lib/agent-rate-limit";
import {
  AgentConversationNotFoundError,
  appendAgentEvent,
  failAgentTurn,
  finishAgentTurn,
  getRecentAgentHistory,
  startAgentTurn,
} from "../../../lib/agent-conversations";
import { agentRequestBodySchema } from "../../../lib/agent-request.mjs";
import { cancelDelete, confirmDelete } from "../../../lib/tools";
import { getSessionUser } from "../../../lib/session";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Sign in to use the task assistant." }, { status: 401 });
    }

    const body = agentRequestBodySchema.parse(await request.json());

    if (body.action === "confirm_delete") {
      const deleted = await confirmDelete(
        user.id,
        body.conversationId,
        body.confirmationToken
      );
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

    if (body.action === "cancel_delete") {
      const canceled = await cancelDelete(
        user.id,
        body.conversationId,
        body.confirmationToken
      );
      if (!canceled) {
        return NextResponse.json(
          { error: "This delete confirmation expired or is no longer valid." },
          { status: 410 }
        );
      }
      return NextResponse.json({ message: "Okay, I will keep the task." });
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

    let turnId: string | undefined;
    try {
      const turn = await startAgentTurn(
        user.id,
        body.conversationId,
        body.requestId,
        body.content
      );
      if (turn.kind === "active") {
        return NextResponse.json(
          {
            error:
              "This conversation has an unfinished request. Wait for it to complete; if it is stuck, check whether its task changes took effect before starting a new conversation.",
          },
          { status: 409 }
        );
      }
      if (turn.kind === "duplicate") {
        return NextResponse.json(
          {
            error:
              turn.status === "completed"
                ? "This request was already completed. Its response is in the conversation."
                : "This request was already received and will not be repeated. Check its existing turn before trying again.",
            requestStatus: turn.status,
          },
          { status: 409 }
        );
      }
      const currentTurnId = turn.turnId;
      turnId = currentTurnId;
      const history = await getRecentAgentHistory(
        user.id,
        body.conversationId,
        currentTurnId
      );
      const result = await runAgent(
        user.id,
        user.timezone,
        body.conversationId,
        currentTurnId,
        history,
        (event) =>
          appendAgentEvent(user.id, body.conversationId, currentTurnId, event)
      );
      await finishAgentTurn(
        user.id,
        body.conversationId,
        currentTurnId,
        "completed"
      );
      return NextResponse.json(result);
    } catch (error) {
      if (turnId) {
        await failAgentTurn(
          user.id,
          body.conversationId,
          turnId,
          "I could not complete that request. Please try again."
        );
      }
      throw error;
    }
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
    if (error instanceof AgentConversationNotFoundError) {
      return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
    }

    console.error(error);
    return NextResponse.json(
      { error: "Could not run the agent. Please try again." },
      { status: 500 }
    );
  }
}
