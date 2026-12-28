import { NextResponse } from "next/server";
import { createAgentConversation, listAgentConversations } from "../../../../lib/agent-conversations";
import { getSessionUser } from "../../../../lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Sign in to view your conversations." }, { status: 401 });
    }
    return NextResponse.json(await listAgentConversations(user.id));
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { error: "Could not load conversations. Please try again." },
      { status: 500 }
    );
  }
}

export async function POST() {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Sign in to create a conversation." }, { status: 401 });
    }
    return NextResponse.json(
      await createAgentConversation(user.id),
      { status: 201 }
    );
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { error: "Could not create a conversation. Please try again." },
      { status: 500 }
    );
  }
}
