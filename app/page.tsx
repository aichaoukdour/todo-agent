"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import "./tasks.css";

type Task = {
  id: string;
  title: string;
  priority: "Urgent" | "High" | "Medium" | "Low";
  due: string;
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

type ActivityEvent = {
  task: Task;
  type: "created" | "updated" | "completed";
  date: Date;
};

type DayActivity = {
  key: string;
  label: string;
  created: number;
  completed: number;
};

const initialMessages: ChatMessage[] = [
  {
    role: "assistant",
    content:
      "I can add, update, sort, and find tasks. I will ask you to confirm before deleting anything.",
  },
];

const priorities: Task["priority"][] = ["Urgent", "High", "Medium", "Low"];
const WATER_GOAL_ML = 4000;
const WATER_STORAGE_KEY = "todo-agent-water-intake";

const localDateKey = (date: Date) => {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
};

const timestampDateKey = (value: string) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : localDateKey(date);
};

const formatDate = (date: string) =>
  date
    ? new Date(`${date}T00:00`).toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
      })
    : "-";

const formatActivityDate = (date: Date) => {
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const day = localDateKey(date);
  if (day === localDateKey(today)) return `Today, ${date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  if (day === localDateKey(yesterday)) return `Yesterday, ${date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

function getActivityEvent(task: Task): ActivityEvent | null {
  const createdAt = task.createdAt ? new Date(task.createdAt) : null;
  const updatedAt = task.updatedAt ? new Date(task.updatedAt) : null;
  const completedAt = task.completedAt ? new Date(task.completedAt) : null;
  const valid = (date: Date | null): date is Date =>
    date !== null && !Number.isNaN(date.getTime());

  if (valid(completedAt) && (!valid(updatedAt) || completedAt >= updatedAt)) {
    return { task, type: "completed", date: completedAt };
  }
  if (valid(updatedAt) && (!valid(createdAt) || updatedAt > createdAt)) {
    return { task, type: "updated", date: updatedAt };
  }
  if (valid(createdAt)) return { task, type: "created", date: createdAt };
  return null;
}

export default function Page() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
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
  const [greeting, setGreeting] = useState("Welcome back");
  const [timerSeconds, setTimerSeconds] = useState(30 * 60);
  const [timerRunning, setTimerRunning] = useState(false);
  const chatLogRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/tasks");
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Request failed");
      setTasks(result.tasks);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load tasks");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const log = chatLogRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages, agentBusy]);

  useEffect(() => {
    const hour = new Date().getHours();
    setGreeting(hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening");
  }, []);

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

  useEffect(() => {
    if (!timerRunning) return;
    const interval = window.setInterval(() => {
      setTimerSeconds((current) => {
        return Math.max(0, current - 1);
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [timerRunning]);

  useEffect(() => {
    if (timerSeconds === 0) setTimerRunning(false);
  }, [timerSeconds]);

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
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "The agent request failed");

      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          content: result.message,
          ...(result.confirmation ? { confirmation: result.confirmation } : {}),
        },
      ]);
      await load();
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
      await load();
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

  function exportSummary() {
    const headers = ["Task", "Priority", "Due", "Status", "Category", "Notes"];
    const rows = tasks.map((task) => [
      task.title,
      task.priority,
      task.due,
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

  function toggleTimer() {
    if (timerSeconds === 0) {
      setTimerSeconds(30 * 60);
      setTimerRunning(true);
      return;
    }
    setTimerRunning((running) => !running);
  }

  function submitQuickAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = (event.currentTarget.elements.namedItem("quick-task") as HTMLInputElement).value;
    if (!value.trim()) return;
    void sendCommand(`Add a task: ${value.trim()}`);
    event.currentTarget.reset();
  }

  const today = localDateKey(new Date());
  const waterTotal = waterEntries.reduce((sum, amount) => sum + amount, 0);
  const waterPercent = Math.min(100, Math.round((waterTotal / WATER_GOAL_ML) * 100));
  const waterRemaining = Math.max(0, WATER_GOAL_ML - waterTotal);
  const taskColorIndex = (taskId: string) => Math.max(0, tasks.findIndex((task) => task.id === taskId)) % 7;
  const categories = Array.from(new Set(tasks.map((task) => task.tag.trim()).filter(Boolean))).sort();
  const visibleTasks = tasks.filter((task) => {
    const matchesCategory = !selectedCategory || task.tag === selectedCategory;
    const needle = searchTerm.trim().toLocaleLowerCase();
    const matchesSearch = !needle || [task.title, task.tag, task.notes, task.priority, task.status]
      .some((value) => value.toLocaleLowerCase().includes(needle));
    return matchesCategory && matchesSearch;
  });
  const inProgressCount = tasks.filter((task) => task.status === "In progress").length;
  const dueTodayCount = tasks.filter(
    (task) => task.due === today && task.status !== "Done"
  ).length;
  const completedCount = tasks.filter((task) => task.status === "Done").length;

  const priorityCounts = priorities.map((priority) => ({
    priority,
    count: tasks.filter((task) => task.priority === priority).length,
  }));
  const maxPriorityCount = Math.max(1, ...priorityCounts.map((item) => item.count));

  const deadlineEnd = new Date();
  deadlineEnd.setDate(deadlineEnd.getDate() + 14);
  const deadlineEndKey = localDateKey(deadlineEnd);
  const deadlines = tasks
    .filter(
      (task) =>
        task.status !== "Done" &&
        task.due &&
        task.due <= deadlineEndKey
    )
    .sort((left, right) => left.due.localeCompare(right.due));

  const recentActivity = tasks
    .map(getActivityEvent)
    .filter((event): event is ActivityEvent => event !== null)
    .sort((left, right) => right.date.getTime() - left.date.getTime())
    .slice(0, 6);

  const weekDays: DayActivity[] = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - (6 - index));
    const key = localDateKey(date);
    return {
      key,
      label: date.toLocaleDateString("en-US", { weekday: "short" }),
      created: tasks.filter((task) => timestampDateKey(task.createdAt) === key).length,
      completed: tasks.filter((task) => timestampDateKey(task.completedAt) === key).length,
    };
  });
  const maxDailyActivity = Math.max(
    1,
    ...weekDays.flatMap((day) => [day.created, day.completed])
  );
  const hasWeeklyActivity = weekDays.some((day) => day.created || day.completed);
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
      taskCount: tasks.filter((task) => task.due === key && task.status !== "Done").length,
    };
  });
  const selectedDayTasks = tasks
    .filter((task) => task.due === selectedCalendarDay)
    .sort((left, right) => left.priority.localeCompare(right.priority));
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
      tasks: tasks.filter((task) => task.due === key).sort((a, b) => a.priority.localeCompare(b.priority)),
    };
  });
  const plannerTitle = calendarView === "Daily"
    ? selectedDate.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })
    : calendarView === "Weekly"
      ? `${plannerDays[0]?.date.toLocaleDateString("en-US", { month: "short", day: "numeric" })} – ${plannerDays[6]?.date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
      : selectedDate.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const timerMinutes = String(Math.floor(timerSeconds / 60)).padStart(2, "0");
  const timerRemainder = String(timerSeconds % 60).padStart(2, "0");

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
          <button type="button" className="tf-rail-bottom" onClick={() => void load()} aria-label="Refresh tasks">↻</button>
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
              <span className="tf-connection"><i className={error ? "offline" : ""} />{error ? "Offline" : loading ? "Loading" : "Database connected"}</span>
              <button className="tf-export" type="button" onClick={generatePlan} disabled={agentBusy}>Plan today</button>
              <button className="tf-export" type="button" onClick={exportSummary} disabled={!tasks.length}>Export CSV</button>
              <button className="tf-icon-button" type="button" onClick={() => void load()} aria-label="Refresh">↻</button>
            </div>
          </header>

          <main className="dashboard-main tf-dashboard" id="dashboard-top">
            <section className="tf-heading-row">
              <div>
                <p className="tf-kicker">YOUR PRODUCTIVITY SPACE</p>
                <h1>My Calendar</h1>
                <p>Plan your tasks by due date and keep your week moving.</p>
              </div>
              <div className="tf-summary-stat"><span>Tasks due today</span><strong>{loading ? "—" : dueTodayCount}</strong></div>
              <div className="tf-summary-stat"><span>Open tasks</span><strong>{loading ? "—" : tasks.filter((task) => task.status !== "Done").length}</strong></div>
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

            {error && <div className="err tf-error" role="alert"><span>{error}</span><button className="retry" type="button" onClick={() => void load()}>Retry</button></div>}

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
                          <i className={`tf-task-dot ${task.priority.toLowerCase()}`} /><span>{task.title}</span><b>{task.status === "Done" ? "✓" : "○"}</b>
                        </button>
                      )) : <p className="tf-muted-note">No tasks due on this date.</p>}
                    </section>

                    <section className="tf-side-list tf-categories dashboard-card">
                      <div className="tf-side-title"><h2>Task lists</h2><button type="button" onClick={() => setSelectedCategory("")}>All</button></div>
                      <button type="button" className={`tf-category-row ${!selectedCategory ? "chosen" : ""}`} onClick={() => setSelectedCategory("")}><i /> All tasks <b>{tasks.length}</b></button>
                      {categories.map((category, index) => <button type="button" key={category} className={`tf-category-row ${selectedCategory === category ? "chosen" : ""}`} onClick={() => setSelectedCategory(category)}><i className={`category-color color-${index % 4}`} /> {category}<b>{tasks.filter((task) => task.tag === category).length}</b></button>)}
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
                                <strong>{task.title}</strong><span>{task.priority} · {task.status}</span>
                              </button>
                            )) : <span className="tf-no-events">No tasks</span>}
                          </div>
                        </div>
                      ))}
                      {calendarView === "Monthly" && <><div className="tf-month-weekdays">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => <span key={day}>{day}</span>)}</div>{plannerDays.map((day) => <div key={day.key} className={`tf-month-day ${day.inMonth ? "" : "outside"} ${day.key === today ? "is-today" : ""} ${day.key === selectedCalendarDay ? "is-selected" : ""}`} onClick={() => setSelectedCalendarDay(day.key)}><button type="button" onClick={() => setSelectedCalendarDay(day.key)}>{day.date.getDate()}</button>{day.tasks.map((task) => <button className={`tf-month-event event-${taskColorIndex(task.id)} ${task.status === "Done" ? "is-done" : ""}`} key={task.id} type="button" title={task.title} onClick={() => void sendCommand(`Set task ${task.id} to ${task.status === "Done" ? "To do" : "Done"}.`)}><strong>{task.title}</strong><span>{task.priority} · {task.status}</span></button>)}</div>)}</>}
                    </div>
                    {!tasks.some((task) => task.due) && <div className="tf-empty-calendar">No due dates yet. Add a due date to place a task on this calendar.</div>}
                  </section>
                </div>

                <section className={`tf-bottom-grid tf-work-grid ${showTasksPanel !== showAssistantPanel ? "single-panel" : ""}`} hidden={!showTasksPanel && !showAssistantPanel}>
                  <article className="dashboard-card task-list-card" id="all-tasks" hidden={!showTasksPanel}>
                    <div className="tf-section-heading"><div><p className="tf-kicker">TASK DATABASE</p><h2>All tasks</h2></div><input className="tf-search" type="search" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Search tasks" aria-label="Search tasks" /><span>{visibleTasks.length} shown</span></div>
                    <div className="tf-table-scroll"><table><thead><tr><th aria-label="Complete" /><th>Task</th><th>Priority</th><th>Due date</th><th>Status</th><th>Category</th></tr></thead><tbody>{visibleTasks.map((task) => <tr key={task.id} className={task.status === "Done" ? "done" : ""}><td><input type="checkbox" checked={task.status === "Done"} disabled={agentBusy} onChange={() => void sendCommand(`Set task ${task.id} to ${task.status === "Done" ? "To do" : "Done"}.`)} aria-label={`Mark ${task.title} ${task.status === "Done" ? "to do" : "done"}`} /></td><td className="task-title">{task.title}</td><td><span className={`pill p-${task.priority.replace(" ", "")}`}>{task.priority}</span></td><td>{formatDate(task.due)}</td><td><span className={`pill s-${task.status.replace(" ", "")}`}>{task.status}</span></td><td>{task.tag || "-"}</td></tr>)}</tbody></table>{!visibleTasks.length && <div className="empty">{tasks.length ? "No tasks match this search or list." : "No tasks yet. Add one with the assistant."}</div>}</div>
                  </article>

                  <section className="chat-panel tf-chat" id="chat-assistant" aria-label="AI task assistant" hidden={!showAssistantPanel}>
                    <div className="chat-heading"><div className="agent-mark">A</div><div><h2>AI assistant</h2><p>Groq + PostgreSQL</p></div><span className="online-dot" /></div>
                    <div className="chat-log" ref={chatLogRef} aria-live="polite">{messages.map((message, index) => <div className={`chat-message ${message.role === "user" ? "from-user" : "from-assistant"}`} key={`${message.role}-${index}`}><p>{message.content}</p>{message.confirmation && <div className="delete-confirmation"><p>Delete “{message.confirmation.title}”?</p><div><button className="confirm-button" type="button" disabled={agentBusy} onClick={() => void confirmDeletion(message.confirmation as Confirmation)}>Confirm delete</button><button className="cancel-button" type="button" disabled={agentBusy} onClick={() => cancelDeletion(message.confirmation!.token)}>Cancel</button></div></div>}</div>)}{agentBusy && <div className="typing">Working on it...</div>}</div>
                    <form className="chat-form" onSubmit={submitChat}><label className="visually-hidden" htmlFor="chat-command">Message the AI assistant</label><textarea id="chat-command" ref={chatInputRef} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Ask, add, update, or sort tasks..." rows={2} maxLength={2000} disabled={agentBusy} /><button type="submit" disabled={agentBusy || !draft.trim()}>Send</button><span>Deletes always need your confirmation.</span></form>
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
