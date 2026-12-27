import { NextResponse } from "next/server";
import { z } from "zod";
import { getCalendarTasks } from "../../../../lib/tasks";
import {
  isValidDateOnly,
  isValidDateRange,
} from "../../../../lib/tasks/date-validation.mjs";
import { getSessionUser } from "../../../../lib/session";

export const dynamic = "force-dynamic";

const DateOnly = z.string().refine(isValidDateOnly, "Expected a valid YYYY-MM-DD date.");
const Query = z
  .object({ startDate: DateOnly, endDate: DateOnly })
  .refine(({ startDate, endDate }) => isValidDateRange(startDate, endDate));

export async function GET(request: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Sign in to view your calendar." }, { status: 401 });
    }

    const url = new URL(request.url);
    const query = Query.parse({
      startDate: url.searchParams.get("startDate"),
      endDate: url.searchParams.get("endDate"),
    });
    const tasks = await getCalendarTasks(user.id, query.startDate, query.endDate);
    return NextResponse.json({ tasks });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Invalid calendar date range." }, { status: 400 });
    }
    console.error(error);
    return NextResponse.json(
      { error: "Could not load calendar tasks. Please try again." },
      { status: 500 }
    );
  }
}
