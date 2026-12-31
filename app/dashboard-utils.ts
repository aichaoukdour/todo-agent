
export type Task = {
  id: string;
  title: string;
  priority: "Urgent" | "High" | "Medium" | "Low";
  due: string;
  time: string;
  status: "To do" | "In progress" | "Done";
  tag: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string;
};

export type Confirmation = {
  token: string;
  taskId: string;
  title: string;
};

export type ChatMessage = {
  id?: string;
  role: "user" | "assistant";
  content: string;
  confirmation?: Confirmation;
  requestId?: string;
  turnStatus?: "in_progress" | "completed" | "failed";
};

export type ConversationSummary = {
  id: string;
  title: string;
  updatedAt: string;
};

export type TaskSort = {
  by: "title" | "priority" | "due" | "status";
  direction: "ascending" | "descending";
};

export type AgentResponse = {
  message: string;
  error?: string;
  confirmation?: Confirmation;
  taskSort?: TaskSort;
};

export type TaskStats = {
  totalTasks: number;
  openTasks: number;
  dueTodayCount: number;
  datedTaskCount: number;
  categories: { tag: string; count: number }[];
};

export type TaskPage = {
  tasks: Task[];
  nextCursor: string | null;
  total: number;
};

export const WATER_GOAL_ML = 4000;
export const WATER_STORAGE_KEY = "todo-agent-water-intake";

export function localDateKey(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function getCalendarRange(month: Date) {
  const firstOfMonth = new Date(
    Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1)
  );

  const start = new Date(firstOfMonth);
  start.setUTCDate(1 - ((firstOfMonth.getUTCDay() + 6) % 7));

  const end = new Date(start);
  end.setUTCDate(start.getUTCDate() + 41);

  return {
    startDate: utcDateKey(start),
    endDate: utcDateKey(end),
  };
}

function utcDateKey(date: Date) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

export function formatDate(date: string) {
  return date
    ? new Date(`${date}T00:00:00.000Z`).toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      })
    : "-";
}

export function formatTime(time: string) {
  if (!time) return "";

  const [hours, minutes] = time.split(":").map(Number);
  const period = hours >= 12 ? "PM" : "AM";

  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${period}`;
}

export function sortTasksForDisplay(tasks: Task[]) {
  const priorityOrder: Record<Task["priority"], number> = {
    Urgent: 0,
    High: 1,
    Medium: 2,
    Low: 3,
  };

  return [...tasks].sort(
    (left, right) =>
      priorityOrder[left.priority] - priorityOrder[right.priority] ||
      (left.time || "99:99").localeCompare(right.time || "99:99")
  );
}

export function groupTasksByDate(tasks: Task[]) {
  const grouped = new Map<string, Task[]>();

  for (const task of tasks) {
    if (!task.due) continue;

    const dayTasks = grouped.get(task.due) ?? [];
    dayTasks.push(task);
    grouped.set(task.due, dayTasks);
  }

  return grouped;
}

export function getTaskToggleCommand(task: Task) {
  return `Set task ${task.id} to ${task.status === "Done" ? "To do" : "Done"}.`;
}

export function getTaskColorIndex(taskId: string) {
  let hash = 0;

  for (const character of taskId) {
    hash = (hash * 31 + character.charCodeAt(0)) % 7;
  }

  return hash;
}

export function buildCalendarDays(
  calendarMonth: Date,
  tasksByDate: Map<string, Task[]>,
  today: string,
  selectedDay: string
) {
  const monthStart = new Date(
    Date.UTC(calendarMonth.getUTCFullYear(), calendarMonth.getUTCMonth(), 1)
  );

  const calendarStart = new Date(monthStart);
  calendarStart.setUTCDate(1 - ((monthStart.getUTCDay() + 6) % 7));

  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(calendarStart);
    date.setUTCDate(calendarStart.getUTCDate() + index);

    const key = utcDateKey(date);

    return {
      date,
      key,
      inMonth: date.getUTCMonth() === calendarMonth.getUTCMonth(),
      isToday: key === today,
      isSelected: selectedDay === key,
      taskCount: (tasksByDate.get(key) ?? []).filter(
        (task) => task.status !== "Done"
      ).length,
    };
  });
}

export function buildPlanner(
  calendarView: "Daily" | "Weekly" | "Monthly",
  selectedDay: string,
  tasksByDate: Map<string, Task[]>
) {
  const [year, month, day] = selectedDay.split("-").map(Number);
  const selectedDate = new Date(Date.UTC(year, month - 1, day));
  const plannerStart = new Date(selectedDate);

  if (calendarView === "Weekly") {
    const mondayOffset = (selectedDate.getUTCDay() + 6) % 7;
    plannerStart.setUTCDate(selectedDate.getUTCDate() - mondayOffset);
  }

  if (calendarView === "Monthly") {
    const monthStart = new Date(
      Date.UTC(selectedDate.getUTCFullYear(), selectedDate.getUTCMonth(), 1)
    );

    plannerStart.setUTCDate(1 - ((monthStart.getUTCDay() + 6) % 7));
  }

  const length =
    calendarView === "Daily" ? 1 : calendarView === "Weekly" ? 7 : 42;

  return Array.from({ length }, (_, index) => {
    const date = new Date(plannerStart);
    date.setUTCDate(plannerStart.getUTCDate() + index);

    const key = utcDateKey(date);

    return {
      date,
      key,
      inMonth: date.getUTCMonth() === selectedDate.getUTCMonth(),
      tasks: sortTasksForDisplay(tasksByDate.get(key) ?? []),
    };
  });
}

export function escapeCsvCell(value: string) {
  const safeValue = /^[\t\r\n ]*[=+\-@]/.test(value)
    ? `'${value}`
    : value;

  return `"${safeValue.replaceAll('"', '""')}"`;
}
