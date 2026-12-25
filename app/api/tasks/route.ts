import { NextResponse } from "next/server";
import { getTasks } from "../../../lib/tasks";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ tasks: await getTasks() });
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
