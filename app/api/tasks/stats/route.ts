import { NextResponse } from "next/server";
import { getTaskStats } from "../../../../lib/tasks";
import { getSessionUser } from "../../../../lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Sign in to view your task stats." }, { status: 401 });
    }
    return NextResponse.json(await getTaskStats(user.id, user.timezone));
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { error: "Could not load task statistics. Please try again." },
      { status: 500 }
    );
  }
}
