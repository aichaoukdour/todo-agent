
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { runAgent } from "../../../lib/agent";
import { getAgentErrorMessage } from "../../../lib/agent-error-messages.mjs";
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
import {
  type CompletedTaskMutation,
  getCommittedTaskMutations,
} from "../../../lib/agent-partial-completion.mjs";
import {
  AgentTurnLeaseLostError,
  getCommittedAgentToolEffects,
  startAgentTurnLeaseHeartbeat,
  type AgentTurnLease,
} from "../../../lib/agent-turn-lease";
import {
  getAgentFailureOutcome,
  persistAgentFailure,
} from "../../../lib/agent-failure-response.mjs";
import { logAgentFailure } from "../../../lib/agent-failure-observability.mjs";
import { cancelDelete, confirmDelete } from "../../../lib/tools";
import { getSessionUser } from "../../../lib/session";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let turnId: string | undefined;
  let failureLogged = false;

  try {
    const user = await getSessionUser();

    if (!user) {
      return NextResponse.json(
        { error: "Sign in to use the task assistant." },
        { status: 401 }
      );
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

      return NextResponse.json({ message: `Deleted "${deleted.title}".` });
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
      console.warn(
        JSON.stringify({
          event: "agent.application_rate_limit",
          classification: "application_rate_limit",
          turnId: null,
        })
      );

      return NextResponse.json(
        {
          error: getAgentErrorMessage(429, "AGENT_RATE_LIMITED"),
          code: "AGENT_RATE_LIMITED",
        },
        {
          status: 429,
          headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
        }
      );
    }

    const completedTaskMutations: CompletedTaskMutation[] = [];
    let currentLease: AgentTurnLease | undefined;
    let leaseHeartbeat:
      | Awaited<ReturnType<typeof startAgentTurnLeaseHeartbeat>>
      | undefined;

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
      const turnLease = turn.lease;

      if (!turnLease) {
        throw new Error("The agent turn lease was not created.");
      }

      currentLease = turnLease;
      const controller = new AbortController();

      leaseHeartbeat = await startAgentTurnLeaseHeartbeat(
        user.id,
        body.conversationId,
        currentTurnId,
        turnLease,
        controller
      );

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
          appendAgentEvent(
            user.id,
            body.conversationId,
            currentTurnId,
            event,
            turnLease
          ),
        (mutation) => completedTaskMutations.push(mutation),
        turnLease,
        controller.signal
      );

      await leaseHeartbeat.stop();
      leaseHeartbeat.assertHealthy();

      await finishAgentTurn(
        user.id,
        body.conversationId,
        currentTurnId,
        "completed",
        turnLease
      );

      return NextResponse.json(result);
    } catch (error) {
      console.error("[agent turn error]", error);

      await leaseHeartbeat?.stop();

      if (
        error instanceof AgentTurnLeaseLostError ||
        leaseHeartbeat?.failure instanceof AgentTurnLeaseLostError
      ) {
        logAgentFailure(error, turnId);
        failureLogged = true;

        return NextResponse.json(
          {
            error:
              "This agent request was interrupted. Task changes may already have been saved; check your tasks before trying again.",
            code: "AGENT_TURN_INTERRUPTED",
          },
          { status: 409 }
        );
      }

      logAgentFailure(error, turnId);
      failureLogged = true;

      let persistedMutations: CompletedTaskMutation[] = [];

      if (turnId) {
        const effects = await getCommittedAgentToolEffects(turnId);
        persistedMutations = getCommittedTaskMutations(effects);
      }

      const mutations =
        persistedMutations.length > 0
          ? persistedMutations
          : completedTaskMutations;

      const outcome = getAgentFailureOutcome(error, mutations);

      try {
        await persistAgentFailure(
          outcome,
          turnId,
          (failedTurnId, message) => {
            if (!currentLease) {
              throw new Error("The agent turn lease is unavailable.");
            }

            return failAgentTurn(
              user.id,
              body.conversationId,
              failedTurnId,
              message,
              currentLease
            );
          }
        );
      } catch (persistenceError) {
        logAgentFailure(persistenceError, turnId);
        throw persistenceError;
      }

      if (
        error instanceof ZodError ||
        error instanceof SyntaxError ||
        error instanceof AgentConversationNotFoundError
      ) {
        throw error;
      }

      return NextResponse.json(outcome.body, {
        status: outcome.status,
        headers: outcome.headers,
      });
    } finally {
      await leaseHeartbeat?.stop();
    }
  } catch (error) {
    console.error("[agent route error]", error);

    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: "Invalid request", details: error.issues },
        { status: 400 }
      );
    }

    if (error instanceof SyntaxError) {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

    if (error instanceof AgentConversationNotFoundError) {
      return NextResponse.json(
        { error: "Conversation not found." },
        { status: 404 }
      );
    }

    if (!failureLogged) {
      logAgentFailure(error, turnId);
    }

    return NextResponse.json(
      { error: "Could not run the agent. Please try again." },
      { status: 500 }
    );
  }
}
