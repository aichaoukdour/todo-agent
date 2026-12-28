import { NextResponse } from "next/server";
import { z } from "zod";
import { getAgentConversation } from "../../../../../lib/agent-conversations";
import { getSessionUser } from "../../../../../lib/session";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ conversationId: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Sign in to view this conversation." }, { status: 401 });
    }

    const { conversationId } = await context.params;
    const parsedId = z.string().uuid().safeParse(conversationId);
    if (!parsedId.success) {
      return NextResponse.json({ error: "Invalid conversation ID." }, { status: 400 });
    }

    const conversation = await getAgentConversation(user.id, parsedId.data);
    if (!conversation) {
      return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
    }
    return NextResponse.json(conversation);
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { error: "Could not load this conversation. Please try again." },
      { status: 500 }
    );
  }
}
