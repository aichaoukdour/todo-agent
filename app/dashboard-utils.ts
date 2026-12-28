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
  const firstOfMonth = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = new Date(firstOfMonth);
  start.setDate(1 - ((firstOfMonth.getDay() + 6) % 7));
  const end = new Date(start);
  end.setDate(start.getDate() + 41);
  return { startDate: localDateKey(start), endDate: localDateKey(end) };
}

export function formatDate(date: string) {
  return date
    ? new Date(`${date}T00:00`).toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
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
  return [...tasks].sort(
    (left, right) =>
      (left.time || "99:99").localeCompare(right.time || "99:99") ||
      left.priority.localeCompare(right.priority)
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
    calendarMonth.getFullYear(),
    calendarMonth.getMonth(),
    1
  );
  const calendarStart = new Date(monthStart);
  calendarStart.setDate(
    1 - ((monthStart.getDay() + 6) % 7)
  );

  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(calendarStart);
    date.setDate(calendarStart.getDate() + index);
    const key = localDateKey(date);
    return {
      date,
      key,
      inMonth: date.getMonth() === calendarMonth.getMonth(),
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
  const selectedDate = new Date(`${selectedDay}T00:00:00`);
  const plannerStart = new Date(selectedDate);

  if (calendarView === "Weekly") {
    const mondayOffset = (selectedDate.getDay() + 6) % 7;
    plannerStart.setDate(selectedDate.getDate() - mondayOffset);
  }
  if (calendarView === "Monthly") {
    const monthStart = new Date(
      selectedDate.getFullYear(),
      selectedDate.getMonth(),
      1
    );
    plannerStart.setDate(
      1 - ((monthStart.getDay() + 6) % 7)
    );
  }

  const length =
    calendarView === "Daily" ? 1 : calendarView === "Weekly" ? 7 : 42;

  return Array.from({ length }, (_, index) => {
    const date = new Date(plannerStart);
    date.setDate(plannerStart.getDate() + index);
    const key = localDateKey(date);
    return {
      date,
      key,
      inMonth: date.getMonth() === selectedDate.getMonth(),
      tasks: sortTasksForDisplay(tasksByDate.get(key) ?? []),
    };
  });
}
