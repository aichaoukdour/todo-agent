import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "../../../lib/session";
import {
  addTask,
  getTasks,
  taskSortFields,
} from "../../../lib/tasks";
import { CreateTaskBody } from "../../../lib/tasks/api-validation";


export const dynamic = "force-dynamic";

const Query = z.object({
  cursor: z
    .string()
    .regex(/^(0|[1-9]\d*)$/)
    .refine((value) => Number.isSafeInteger(Number(value)))
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  search: z.string().trim().max(200).optional(),
  tag: z.string().max(40).optional(),
  sortBy: z.enum(taskSortFields).optional(),
  direction: z.enum(["ascending", "descending"]).optional(),
});

export async function GET(request: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Sign in to view your tasks." }, { status: 401 });
    }
    const url = new URL(request.url);
    const query = Query.parse({
      cursor: url.searchParams.get("cursor") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      search: url.searchParams.get("search") ?? undefined,
      tag: url.searchParams.get("tag") ?? undefined,
      sortBy: url.searchParams.get("sortBy") ?? undefined,
      direction: url.searchParams.get("direction") ?? undefined,
    });
    return NextResponse.json(
      await getTasks(user.id, query.cursor, query.limit, query)
    );
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Invalid pagination parameters." }, { status: 400 });
    }
    console.error(error);
    return NextResponse.json(
      { error: "Could not load tasks. Please try again." },
      { status: 500 }
    );
  }
}
export async function POST(request: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json(
        { error: "Sign in to create a task." },
        { status: 401 }
      );
    }

    const body = CreateTaskBody.parse(await request.json());
    const task = await addTask(user.id, body, user.timezone);

    return NextResponse.json(task, { status: 201 });
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      return NextResponse.json(
        { error: "Invalid task details." },
        { status: 400 }
      );
    }

    console.error(error);
    return NextResponse.json(
      { error: "Could not create task. Please try again." },
      { status: 500 }
    );
  }
}
