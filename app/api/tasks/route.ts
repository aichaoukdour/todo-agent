import { NextResponse } from "next/server";
import { getTasks } from "../../../lib/tasks";
import { getSessionUser } from "../../../lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Sign in to view your tasks." }, { status: 401 });
    }
    return NextResponse.json({ tasks: await getTasks(user.id) });
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Could not load tasks.",
      },
      { status: 500 }
    );
  }
}
