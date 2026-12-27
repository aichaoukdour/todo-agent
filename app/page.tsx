"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AuthPanel } from "./auth-panel";
import { ProfileMenu } from "./profile-menu";
import { authClient } from "../lib/auth-client";
import "./tasks.css";

type Task = {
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

type Confirmation = {
  token: string;
  taskId: string;
  title: string;
};

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  confirmation?: Confirmation;
};

type AgentResponse = {
  message: string;
  error?: string;
  confirmation?: Confirmation;
  taskSort?: TaskSort;
};

type TaskSort = {
  by: "title" | "priority" | "due" | "status";
  direction: "ascending" | "descending";
};

type TaskStats = {
  totalTasks: number;
  openTasks: number;
  dueTodayCount: number;
  datedTaskCount: number;
  categories: { tag: string; count: number }[];
};

type TaskPage = {
  tasks: Task[];
  nextCursor: string | null;
  total: number;
};

const initialMessages: ChatMessage[] = [
  {
    role: "assistant",
    content:
      "I can add, update, sort, and find tasks. I will ask you to confirm before deleting anything.",
  },
];

const WATER_GOAL_ML = 4000;
const WATER_STORAGE_KEY = "todo-agent-water-intake";

const localDateKey = (date: Date) => {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
};

function getCalendarRange(month: Date) {
  const firstOfMonth = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = new Date(firstOfMonth);
  start.setDate(1 - ((firstOfMonth.getDay() + 6) % 7));
  const end = new Date(start);
  end.setDate(start.getDate() + 41);
  return { startDate: localDateKey(start), endDate: localDateKey(end) };
}

const formatDate = (date: string) =>
  date
    ? new Date(`${date}T00:00`).toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
      })
    : "-";

const formatTime = (time: string) => {
  if (!time) return "";
  const [hours, minutes] = time.split(":").map(Number);
  const period = hours >= 12 ? "PM" : "AM";
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${period}`;
};

export default function Page() {
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const sessionUserId = session?.user.id;
  const [tasks, setTasks] = useState<Task[]>([]);
  const [calendarTasks, setCalendarTasks] = useState<Task[]>([]);
  const [taskStats, setTaskStats] = useState<TaskStats | null>(null);
  const [taskTotal, setTaskTotal] = useState(0);
  const [taskNextCursor, setTaskNextCursor] = useState<string | null>(null);
  const [taskListLoading, setTaskListLoading] = useState(false);
  const [taskSort, setTaskSort] = useState<TaskSort | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [draft, setDraft] = useState("");
  const [agentBusy, setAgentBusy] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [calendarMonth, setCalendarMonth] = useState(() => new Date());
  const [selectedCalendarDay, setSelectedCalendarDay] = useState(() => localDateKey(new Date()));
  const [calendarView, setCalendarView] = useState<"Daily" | "Weekly" | "Monthly">("Weekly");
  const [showTasksPanel, setShowTasksPanel] = useState(false);
  const [showAssistantPanel, setShowAssistantPanel] = useState(false);
  const [waterEntries, setWaterEntries] = useState<number[]>([]);
  const [waterDay, setWaterDay] = useState(() => localDateKey(new Date()));
  const chatLogRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<HTMLTextAreaElement>(null);
  const taskNextCursorRef = useRef<string | null>(null);
  const taskRequestVersionRef = useRef(0);
  const statsRequestVersionRef = useRef(0);
  const calendarRequestVersionRef = useRef(0);

  const loadTasks = useCallback(async (append = false) => {
    const cursor = append ? taskNextCursorRef.current : null;
    if (append && !cursor) return;
    const requestVersion = ++taskRequestVersionRef.current;
    if (!append) {
      taskNextCursorRef.current = null;
      setTaskNextCursor(null);
      setLoading(true);
    }
    setTaskListLoading(true);
    try {
      const params = new URLSearchParams({ limit: "50" });
      if (cursor) params.set("cursor", cursor);
      if (searchTerm.trim()) params.set("search", searchTerm.trim());
      if (selectedCategory) params.set("tag", selectedCategory);
      if (taskSort) {
        params.set("sortBy", taskSort.by);
        params.set("direction", taskSort.direction);
      }
      const response = await fetch(`/api/tasks?${params.toString()}`);
      const result = (await response.json()) as TaskPage & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Request failed");
      if (requestVersion !== taskRequestVersionRef.current) return;
      setTasks((current) => (append ? [...current, ...result.tasks] : result.tasks));
      taskNextCursorRef.current = result.nextCursor;
      setTaskNextCursor(result.nextCursor);
      setTaskTotal(result.total);
      setError("");
    } catch (cause) {
      if (requestVersion === taskRequestVersionRef.current) {
        setError(cause instanceof Error ? cause.message : "Could not load tasks");
      }
    } finally {
      if (requestVersion === taskRequestVersionRef.current) {
        setTaskListLoading(false);
        setLoading(false);
      }
    }
  }, [searchTerm, selectedCategory, taskSort]);

  const loadStats = useCallback(async () => {
    const requestVersion = ++statsRequestVersionRef.current;
    try {
      const response = await fetch("/api/tasks/stats");
      const result = (await response.json()) as TaskStats & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not load task statistics.");
      if (requestVersion === statsRequestVersionRef.current) setTaskStats(result);
    } catch (cause) {
      if (requestVersion === statsRequestVersionRef.current) {
        setError(cause instanceof Error ? cause.message : "Could not load task statistics.");
      }
    }
  }, []);

  const loadCalendar = useCallback(async () => {
    const requestVersion = ++calendarRequestVersionRef.current;
    try {
      const range = getCalendarRange(calendarMonth);
      const params = new URLSearchParams(range);
      const response = await fetch(`/api/tasks/calendar?${params.toString()}`);
      const result = (await response.json()) as { tasks?: Task[]; error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not load calendar tasks.");
      if (requestVersion === calendarRequestVersionRef.current) {
        setCalendarTasks(result.tasks ?? []);
      }
    } catch (cause) {
      if (requestVersion === calendarRequestVersionRef.current) {
        setError(cause instanceof Error ? cause.message : "Could not load calendar tasks.");
      }
    }
  }, [calendarMonth]);

  useEffect(() => {
    if (!sessionUserId) {
      taskRequestVersionRef.current += 1;
      statsRequestVersionRef.current += 1;
      calendarRequestVersionRef.current += 1;
      setTasks([]);
      setCalendarTasks([]);
      setTaskStats(null);
      setTaskTotal(0);
      setTaskNextCursor(null);
      taskNextCursorRef.current = null;
      setLoading(false);
      return;
    }
    void loadTasks();
  }, [loadTasks, sessionUserId]);

  useEffect(() => {
    if (sessionUserId) void loadStats();
  }, [loadStats, sessionUserId]);

  useEffect(() => {
    if (sessionUserId) void loadCalendar();
  }, [loadCalendar, sessionUserId]);

  const refreshDashboard = useCallback(async () => {
    await Promise.all([loadTasks(), loadStats(), loadCalendar()]);
  }, [loadCalendar, loadStats, loadTasks]);

  useEffect(() => {
    const log = chatLogRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages, agentBusy]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(WATER_STORAGE_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved);
      const currentDay = localDateKey(new Date());
      if (parsed.date === currentDay && Array.isArray(parsed.entries)) {
        setWaterEntries(parsed.entries.filter((entry: unknown): entry is number => typeof entry === "number" && Number.isFinite(entry) && entry > 0));
      } else {
        localStorage.removeItem(WATER_STORAGE_KEY);
      }
    } catch {
      localStorage.removeItem(WATER_STORAGE_KEY);
    }
  }, []);

  useEffect(() => {
    const interval = window.setInterval(() => {
      const currentDay = localDateKey(new Date());
      if (currentDay !== waterDay) {
        setWaterDay(currentDay);
        setWaterEntries([]);
        localStorage.removeItem(WATER_STORAGE_KEY);
      }
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [waterDay]);

  async function sendCommand(text: string) {
    const content = text.trim();
    if (!content || agentBusy) return;

    const nextMessages = [...messages, { role: "user" as const, content }];
    setMessages(nextMessages);
    setDraft("");
    setAgentBusy(true);
    setError("");

    try {
      const response = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: nextMessages.slice(-12).map(({ role, content: message }) => ({
            role,
            content: message,
          })),
        }),
      });
      const result = (await response.json()) as AgentResponse;
      if (!response.ok) throw new Error(result.error ?? "The agent request failed");

      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          content: result.message,
          ...(result.confirmation ? { confirmation: result.confirmation } : {}),
        },
      ]);
      if (result.taskSort) {
        setTaskSort(result.taskSort);
      } else {
        await Promise.all([loadTasks(), loadStats(), loadCalendar()]);
      }
    } catch (cause) {
      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          content:
            cause instanceof Error ? cause.message : "Could not reach the agent.",
        },
      ]);
    } finally {
      setAgentBusy(false);
    }
  }

  async function confirmDeletion(confirmation: Confirmation) {
    setAgentBusy(true);
    try {
      const response = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmationToken: confirmation.token }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Could not delete task");

      setMessages((current) => [
        ...current.map((message) =>
          message.confirmation?.token === confirmation.token
            ? { ...message, confirmation: undefined }
            : message
        ),
        { role: "assistant", content: result.message },
      ]);
      await refreshDashboard();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete task.");
    } finally {
      setAgentBusy(false);
    }
  }

  function cancelDeletion(token: string) {
    setMessages((current) => [
      ...current.map((message) =>
        message.confirmation?.token === token
          ? { ...message, confirmation: undefined }
          : message
      ),
      { role: "assistant", content: "Okay, I will keep the task." },
    ]);
  }

  function submitChat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendCommand(draft);
  }

  function startNewTask() {
    setDraft("Add a task: ");
    setShowAssistantPanel(true);
    window.setTimeout(() => {
      document.getElementById("chat-assistant")?.scrollIntoView({ behavior: "smooth" });
      chatInputRef.current?.focus();
    }, 0);
  }

  function openAssistant() {
    setShowAssistantPanel(true);
    window.setTimeout(() => {
      document.getElementById("chat-assistant")?.scrollIntoView({ behavior: "smooth" });
      chatInputRef.current?.focus();
    }, 0);
  }

  function openTaskList() {
    setShowTasksPanel(true);
    window.setTimeout(() => document.getElementById("all-tasks")?.scrollIntoView({ behavior: "smooth" }), 0);
  }

  function generatePlan() {
    void sendCommand(
      "Generate a practical daily plan from my open tasks, prioritizing overdue and urgent work. Suggest an order and time blocks, but do not change or create tasks."
    );
    openAssistant();
  }

  async function exportSummary() {
    setExporting(true);
    setError("");
    try {
      const allTasks: Task[] = [];
      let cursor: string | null = null;
      do {
        const params = new URLSearchParams({ limit: "100" });
        if (cursor) params.set("cursor", cursor);
        if (taskSort) {
          params.set("sortBy", taskSort.by);
          params.set("direction", taskSort.direction);
        }
        const response = await fetch(`/api/tasks?${params.toString()}`);
        const result = (await response.json()) as TaskPage & { error?: string };
        if (!response.ok) throw new Error(result.error ?? "Could not export tasks.");
        allTasks.push(...result.tasks);
        cursor = result.nextCursor;
      } while (cursor);

      const headers = ["Task", "Priority", "Due", "Time", "Status", "Category", "Notes"];
      const rows = allTasks.map((task) => [
        task.title,
        task.priority,
        task.due,
        task.time,
        task.status,
        task.tag,
        task.notes,
      ]);
      const csv = [headers, ...rows]
        .map((row) => row.map((value) => `"${value.replaceAll('"', '""')}"`).join(","))
        .join("\r\n");
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "todo-agent-summary.csv";
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not export tasks.");
    } finally {
      setExporting(false);
    }
  }

  function moveCalendarMonth(amount: number) {
    const next = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + amount, 1);
    setCalendarMonth(next);
    setSelectedCalendarDay(localDateKey(next));
  }

  function movePlanner(amount: number) {
    const selected = new Date(`${selectedCalendarDay}T00:00:00`);
    if (calendarView === "Monthly") selected.setMonth(selected.getMonth() + amount);
    else selected.setDate(selected.getDate() + amount * (calendarView === "Weekly" ? 7 : 1));
    setCalendarMonth(new Date(selected.getFullYear(), selected.getMonth(), 1));
    setSelectedCalendarDay(localDateKey(selected));
  }

  function changeWaterIntake(amount: number) {
    const next = amount > 0 ? [...waterEntries, amount] : waterEntries.slice(0, -1);
    const currentDay = localDateKey(new Date());
    setWaterDay(currentDay);
    setWaterEntries(next);
    localStorage.setItem(WATER_STORAGE_KEY, JSON.stringify({ date: currentDay, entries: next }));
  }

  const today = localDateKey(new Date());
  const waterTotal = waterEntries.reduce((sum, amount) => sum + amount, 0);
  const waterPercent = Math.min(100, Math.round((waterTotal / WATER_GOAL_ML) * 100));
  const waterRemaining = Math.max(0, WATER_GOAL_ML - waterTotal);
  const taskColorIndex = (taskId: string) => {
    let hash = 0;
    for (const character of taskId) {
      hash = (hash * 31 + character.charCodeAt(0)) % 7;
    }
    return hash;
  };
  const categories = taskStats?.categories ?? [];
  const calendarTasksByDate = new Map<string, Task[]>();
  for (const task of calendarTasks) {
    if (!task.due) continue;
    const dayTasks = calendarTasksByDate.get(task.due) ?? [];
    dayTasks.push(task);
    calendarTasksByDate.set(task.due, dayTasks);
  }

  const monthStart = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
  const calendarStart = new Date(monthStart);
  calendarStart.setDate(1 - ((monthStart.getDay() + 6) % 7));
  const calendarDays = Array.from({ length: 42 }, (_, index) => {
    const date = new Date(calendarStart);
    date.setDate(calendarStart.getDate() + index);
    const key = localDateKey(date);
    return {
      date,
      key,
      inMonth: date.getMonth() === calendarMonth.getMonth(),
      isToday: key === today,
      taskCount: (calendarTasksByDate.get(key) ?? []).filter(
        (task) => task.status !== "Done"
      ).length,
    };
  });
  const selectedDayTasks = (calendarTasksByDate.get(selectedCalendarDay) ?? [])
    .sort((left, right) =>
      (left.time || "99:99").localeCompare(right.time || "99:99") ||
      left.priority.localeCompare(right.priority)
    );
  const selectedDate = new Date(`${selectedCalendarDay}T00:00:00`);
  const mondayOffset = (selectedDate.getDay() + 6) % 7;
  const plannerStart = new Date(selectedDate);
  if (calendarView === "Weekly") plannerStart.setDate(selectedDate.getDate() - mondayOffset);
  if (calendarView === "Monthly") plannerStart.setDate(1 - ((new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1).getDay() + 6) % 7));
  const plannerLength = calendarView === "Daily" ? 1 : calendarView === "Weekly" ? 7 : 42;
  const plannerDays = Array.from({ length: plannerLength }, (_, index) => {
    const date = new Date(plannerStart);
    date.setDate(plannerStart.getDate() + index);
    const key = localDateKey(date);
    return {
      date,
      key,
      inMonth: date.getMonth() === selectedDate.getMonth(),
      tasks: [...(calendarTasksByDate.get(key) ?? [])].sort((a, b) =>
        (a.time || "99:99").localeCompare(b.time || "99:99") ||
        a.priority.localeCompare(b.priority)
      ),
    };
  });
  const plannerTitle = calendarView === "Daily"
    ? selectedDate.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })
    : calendarView === "Weekly"
      ? `${plannerDays[0]?.date.toLocaleDateString("en-US", { month: "short", day: "numeric" })} – ${plannerDays[6]?.date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
      : selectedDate.toLocaleDateString("en-US", { month: "long", year: "numeric" });

  if (sessionPending) {
    return <main className="auth-screen"><p role="status">Checking your session…</p></main>;
  }

  if (!session) return <AuthPanel />;

  return (
    <div className="app dashboard-app">
      <div className="app-shell tf-shell">
        <aside className="sidebar tf-rail">
          <a className="tf-brand-mark" href="#dashboard-top" aria-label="Todo Agent home">T</a>
          <nav className="tf-rail-nav" aria-label="Main navigation">
            <a href="#dashboard-top" className="tf-rail-link is-active" aria-label="Dashboard">⌂</a>
            <button type="button" className="tf-rail-link" onClick={openTaskList} aria-label="Task list">☷</button>
            <a href="#calendar" className="tf-rail-link" aria-label="Calendar">▦</a>
            <button type="button" className="tf-rail-link" onClick={openAssistant} aria-label="AI assistant">✉</button>
          </nav>
          <button type="button" className="tf-rail-bottom" onClick={() => void refreshDashboard()} aria-label="Refresh tasks">↻</button>
        </aside>

        <div className="main-column tf-main-column">
          <header className="tf-topbar">
            <div className="tf-brand-name">Todo Agent</div>
            <nav className="tf-view-tabs" aria-label="Calendar view">
              {(["Daily", "Weekly", "Monthly"] as const).map((view) => (
                <button key={view} type="button" className={calendarView === view ? "active" : ""} onClick={() => setCalendarView(view)}>{view}</button>
              ))}
            </nav>
            <div className="tf-top-actions">
              <ProfileMenu
                name={session.user.name}
                email={session.user.email}
                timezone={session.user.timezone}
              />
              <span className="tf-connection"><i className={error ? "offline" : ""} />{error ? "Offline" : loading ? "Loading" : "Database connected"}</span>
              <button className="tf-export" type="button" onClick={generatePlan} disabled={agentBusy}>Plan today</button>
              <button className="tf-export" type="button" onClick={() => void exportSummary()} disabled={!taskStats?.totalTasks || exporting}>{exporting ? "Exporting…" : "Export CSV"}</button>
              <button className="tf-icon-button" type="button" onClick={() => void refreshDashboard()} aria-label="Refresh">↻</button>
            </div>
          </header>

          <main className="dashboard-main tf-dashboard" id="dashboard-top">
            <section className="tf-heading-row">
              <div>
                <p className="tf-kicker">YOUR PRODUCTIVITY SPACE</p>
                <h1>My Calendar</h1>
                <p>Plan your tasks by due date and keep your week moving.</p>
              </div>
              <div className="tf-summary-stat"><span>Tasks due today</span><strong>{loading ? "—" : taskStats?.dueTodayCount ?? 0}</strong></div>
              <div className="tf-summary-stat"><span>Open tasks</span><strong>{loading ? "—" : taskStats?.openTasks ?? 0}</strong></div>
              <button className="tf-add-button" type="button" onClick={startNewTask}><span>+</span> Add task</button>
            </section>

            <section className="tf-water-widget" aria-label="Daily water tracker">
              <svg className="tf-water-glass" viewBox="0 0 80 140" role="img" aria-label={`${waterPercent}% of daily water goal`}>
                <defs><clipPath id="water-glass-clip"><path d="M11 7 H69 L59 133 H21 Z" /></clipPath></defs>
                <path d="M11 7 H69 L59 133 H21 Z" fill="#e9f2ff" stroke="#8cb8eb" strokeWidth="4" strokeLinejoin="round" />
                <rect x="14" y={129 - (116 * waterPercent) / 100} width="52" height={(116 * waterPercent) / 100} fill="#4b95ef" clipPath="url(#water-glass-clip)" />
              </svg>
              <div className="tf-water-info">
                <div className="tf-water-meta"><span>Today · {waterPercent}%</span><button type="button" onClick={() => changeWaterIntake(-1)} disabled={!waterEntries.length} aria-label="Undo last water entry">↶</button></div>
                <strong>{waterTotal.toLocaleString("en-US")} ml</strong>
                <b>{waterRemaining.toLocaleString("en-US")} ml left</b>
                <span className="tf-water-goal">Daily goal · {WATER_GOAL_ML.toLocaleString("en-US")} ml</span>
              </div>
              <div className="tf-water-actions" aria-label="Add water">
                {[150, 250, 500].map((amount) => <button className={amount === 250 ? "featured" : ""} key={amount} type="button" onClick={() => changeWaterIntake(amount)}>+{amount}</button>)}
              </div>
            </section>

            {error && <div className="err tf-error" role="alert"><span>{error}</span><button className="retry" type="button" onClick={() => void refreshDashboard()}>Retry</button></div>}

            {loading && !tasks.length ? (
              <div className="dashboard-loading tf-loading" role="status">Loading your tasks…</div>
            ) : error && !tasks.length ? (
              <div className="dashboard-empty tf-loading">Your calendar could not load. Check the database connection and retry.</div>
            ) : (
              <>
                <div className="tf-calendar-layout">
                  <aside className="tf-calendar-sidebar">
                    <section className="tf-mini-calendar dashboard-card" aria-label="Choose a date">
                      <div className="tf-mini-heading">
                        <h2>{calendarMonth.toLocaleDateString("en-US", { month: "long", year: "numeric" })}</h2>
                        <div><button type="button" onClick={() => moveCalendarMonth(-1)} aria-label="Previous month">‹</button><button type="button" onClick={() => moveCalendarMonth(1)} aria-label="Next month">›</button></div>
                      </div>
                      <div className="tf-mini-weekdays">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => <span key={day}>{day}</span>)}</div>
                      <div className="tf-mini-days">
                        {calendarDays.map((day) => (
                          <button key={day.key} type="button" onClick={() => { setSelectedCalendarDay(day.key); if (!day.inMonth) setCalendarMonth(new Date(day.date.getFullYear(), day.date.getMonth(), 1)); }} className={`${day.inMonth ? "" : "outside"} ${day.isToday ? "today" : ""} ${selectedCalendarDay === day.key ? "selected" : ""}`} aria-label={`${day.key}${day.taskCount ? `, ${day.taskCount} open tasks` : ""}`}>
                            {day.date.getDate()}{day.taskCount > 0 && <i />}
                          </button>
                        ))}
                      </div>
                    </section>

                    <section className="tf-side-list dashboard-card">
                      <div className="tf-side-title"><h2>{selectedCalendarDay === today ? "Today’s tasks" : formatDate(selectedCalendarDay)}</h2><span>{selectedDayTasks.length}</span></div>
                      {selectedDayTasks.length ? selectedDayTasks.slice(0, 6).map((task) => (
                        <button className={`tf-side-task ${task.status === "Done" ? "is-done" : ""}`} key={task.id} type="button" onClick={() => void sendCommand(`Set task ${task.id} to ${task.status === "Done" ? "To do" : "Done"}.`)}>
                          <i className={`tf-task-dot ${task.priority.toLowerCase()}`} /><span>{task.title}</span>{task.time && <small>{formatTime(task.time)}</small>}<b>{task.status === "Done" ? "✓" : "○"}</b>
                        </button>
                      )) : <p className="tf-muted-note">No tasks due on this date.</p>}
                    </section>

                    <section className="tf-side-list tf-categories dashboard-card">
                      <div className="tf-side-title"><h2>Task lists</h2><button type="button" onClick={() => setSelectedCategory("")}>All</button></div>
                      <button type="button" className={`tf-category-row ${!selectedCategory ? "chosen" : ""}`} onClick={() => setSelectedCategory("")}><i /> All tasks <b>{taskStats?.totalTasks ?? 0}</b></button>
                      {categories.map((category, index) => <button type="button" key={category.tag} className={`tf-category-row ${selectedCategory === category.tag ? "chosen" : ""}`} onClick={() => setSelectedCategory(category.tag)}><i className={`category-color color-${index % 4}`} /> {category.tag}<b>{category.count}</b></button>)}
                      {!categories.length && <p className="tf-muted-note">Categories will appear here when your tasks have them.</p>}
                    </section>
                  </aside>

                  <section className={`tf-schedule dashboard-card ${calendarView === "Monthly" ? "is-monthly" : ""}`} id="calendar" aria-label={`${calendarView} task calendar`}>
                    <div className="tf-schedule-heading">
                      <div><p className="tf-kicker">TASK SCHEDULE</p><h2>{plannerTitle}</h2></div>
                      <div className="tf-schedule-controls"><button type="button" onClick={() => { setCalendarView("Weekly"); setSelectedCalendarDay(today); setCalendarMonth(new Date()); }}>Today</button><button type="button" onClick={() => movePlanner(-1)} aria-label="Previous period">‹</button><button type="button" onClick={() => movePlanner(1)} aria-label="Next period">›</button></div>
                    </div>
                    <div className={`tf-planner-grid view-${calendarView.toLowerCase()}`}>
                      {calendarView !== "Monthly" && plannerDays.map((day) => (
                        <div className={`tf-planner-day ${day.key === today ? "is-today" : ""} ${day.key === selectedCalendarDay ? "is-selected" : ""}`} key={day.key}>
                          <button className="tf-day-heading" type="button" onClick={() => setSelectedCalendarDay(day.key)}><span>{day.date.toLocaleDateString("en-US", { weekday: "short" })}</span><strong>{day.date.getDate()}</strong></button>
                          <div className="tf-day-events">
                            {day.tasks.length ? day.tasks.map((task) => (
                              <button type="button" key={task.id} className={`tf-event-card event-${taskColorIndex(task.id)} ${task.status === "Done" ? "is-done" : ""}`} onClick={() => void sendCommand(`Set task ${task.id} to ${task.status === "Done" ? "To do" : "Done"}.`)} title={`${task.title} · ${task.priority} · ${task.status}`}>
                                <strong>{task.title}</strong><span>{task.time ? `${formatTime(task.time)} · ` : ""}{task.priority} · {task.status}</span>
                              </button>
                            )) : <span className="tf-no-events">No tasks</span>}
                          </div>
                        </div>
                      ))}
                      {calendarView === "Monthly" && <><div className="tf-month-weekdays">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => <span key={day}>{day}</span>)}</div>{plannerDays.map((day) => <div key={day.key} className={`tf-month-day ${day.inMonth ? "" : "outside"} ${day.key === today ? "is-today" : ""} ${day.key === selectedCalendarDay ? "is-selected" : ""}`} onClick={() => setSelectedCalendarDay(day.key)}><button type="button" onClick={() => setSelectedCalendarDay(day.key)}>{day.date.getDate()}</button>{day.tasks.map((task) => <button className={`tf-month-event event-${taskColorIndex(task.id)} ${task.status === "Done" ? "is-done" : ""}`} key={task.id} type="button" title={`${task.title}${task.time ? ` · ${formatTime(task.time)}` : ""}`} onClick={() => void sendCommand(`Set task ${task.id} to ${task.status === "Done" ? "To do" : "Done"}.`)}><strong>{task.title}</strong><span>{task.time ? `${formatTime(task.time)} · ` : ""}{task.priority} · {task.status}</span></button>)}</div>)}</>}
                    </div>
                    {taskStats?.datedTaskCount === 0 && <div className="tf-empty-calendar">No due dates yet. Add a due date to place a task on this calendar.</div>}
                  </section>
                </div>

                <section className={`tf-bottom-grid tf-work-grid ${showTasksPanel !== showAssistantPanel ? "single-panel" : ""}`} hidden={!showTasksPanel && !showAssistantPanel}>
                  <article className="dashboard-card task-list-card" id="all-tasks" hidden={!showTasksPanel}>
                    <div className="tf-section-heading"><div><p className="tf-kicker">TASK DATABASE</p><h2>All tasks</h2></div><input className="tf-search" type="search" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Search tasks" aria-label="Search tasks" /><span>{tasks.length} of {taskTotal} shown</span></div>
                    <div className="tf-table-scroll"><table><thead><tr><th aria-label="Complete" /><th>Task</th><th>Priority</th><th>Due date</th><th>Time</th><th>Status</th><th>Category</th></tr></thead><tbody>{tasks.map((task) => <tr key={task.id} className={task.status === "Done" ? "done" : ""}><td><input type="checkbox" checked={task.status === "Done"} disabled={agentBusy} onChange={() => void sendCommand(`Set task ${task.id} to ${task.status === "Done" ? "To do" : "Done"}.`)} aria-label={`Mark ${task.title} ${task.status === "Done" ? "to do" : "done"}`} /></td><td className="task-title">{task.title}</td><td><span className={`pill p-${task.priority.replace(" ", "")}`}>{task.priority}</span></td><td>{formatDate(task.due)}</td><td>{task.time ? formatTime(task.time) : "-"}</td><td><span className={`pill s-${task.status.replace(" ", "")}`}>{task.status}</span></td><td>{task.tag || "-"}</td></tr>)}</tbody></table>{!tasks.length && <div className="empty">{taskTotal ? "No tasks match this search or list." : "No tasks yet. Add one with the assistant."}</div>}</div>
                    {taskNextCursor && <button className="tf-export" type="button" onClick={() => void loadTasks(true)} disabled={taskListLoading}>{taskListLoading ? "Loading…" : "Load more tasks"}</button>}
                  </article>

                  <section className="chat-panel tf-chat" id="chat-assistant" aria-label="AI task assistant" hidden={!showAssistantPanel}>
                    <div className="chat-heading"><div className="agent-mark">A</div><div><h2>AI assistant</h2><p>Groq + PostgreSQL</p></div><span className="online-dot" /></div>
                    <div className="chat-log" ref={chatLogRef} aria-live="polite">{messages.map((message, index) => <div className={`chat-message ${message.role === "user" ? "from-user" : "from-assistant"}`} key={`${message.role}-${index}`}><p>{message.content}</p>{message.confirmation && <div className="delete-confirmation"><p>Delete “{message.confirmation.title}”?</p><div><button className="confirm-button" type="button" disabled={agentBusy} onClick={() => void confirmDeletion(message.confirmation as Confirmation)}>Confirm delete</button><button className="cancel-button" type="button" disabled={agentBusy} onClick={() => cancelDeletion(message.confirmation!.token)}>Cancel</button></div></div>}</div>)}{agentBusy && <div className="typing">Working on it...</div>}</div>
                    <form className="chat-form" onSubmit={submitChat}><label className="visually-hidden" htmlFor="chat-command">Message the AI assistant</label><textarea id="chat-command" ref={chatInputRef} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Ask, add tasks with dates or times, update, or sort..." rows={2} maxLength={2000} disabled={agentBusy} /><button type="submit" disabled={agentBusy || !draft.trim()}>Send</button><span>Deletes always need your confirmation.</span></form>
                  </section>
                </section>
              </>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
