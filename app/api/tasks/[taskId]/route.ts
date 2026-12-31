import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "../../../../lib/session";
import { updateTask } from "../../../../lib/tasks";
import {
  TaskId,
  UpdateTaskBody,
} from "../../../../lib/tasks/api-validation";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ taskId: string }> }
) {
  try {
    const user = await getSessionUser();

    if (!user) {
      return NextResponse.json(
        { error: "Sign in to update your tasks." },
        { status: 401 }
      );
    }

    const { taskId } = await context.params;
    const parsedId = TaskId.safeParse(taskId);

    if (!parsedId.success) {
      return NextResponse.json(
        { error: "Invalid task ID." },
        { status: 400 }
      );
    }

    const patch = UpdateTaskBody.parse(await request.json());

    const task = await updateTask(
      user.id,
      parsedId.data,
      patch,
      user.timezone
    );

    if (!task) {
      return NextResponse.json(
        { error: "Task not found." },
        { status: 404 }
      );
    }

    return NextResponse.json(task);
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      return NextResponse.json(
        { error: "Invalid task details." },
        { status: 400 }
      );
    }

    console.error(error);
    return NextResponse.json(
      { error: "Could not update task. Please try again." },
      { status: 500 }
    );
  }
}