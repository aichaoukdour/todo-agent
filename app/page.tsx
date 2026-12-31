"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AuthPanel } from "./auth-panel";
import { ProfileMenu } from "./profile-menu";
import { getAgentErrorMessage } from "../lib/agent-error-messages.mjs";
import {
  getStoredAgentFailureState,
  shouldRefreshDashboardAfterAgentFailure,
} from "../lib/agent-partial-completion.mjs";
import { authClient } from "../lib/auth-client";
import {
  DEFAULT_APPLICATION_TIME_ZONE,
  getCurrentDateInTimeZone,
} from "../lib/application-timezone.mjs";
import { AssistantPanel, TaskListPanel } from "./dashboard-panels";
import {
  buildCalendarDays,
  buildPlanner,
  escapeCsvCell,
  formatDate,
  formatTime,
  getCalendarRange,
  getTaskColorIndex,
  groupTasksByDate,
  localDateKey,
  sortTasksForDisplay,
  WATER_GOAL_ML,
  WATER_STORAGE_KEY,
  type AgentResponse,
  type ChatMessage,
  type Confirmation,
  type ConversationSummary,
  type Task,
  type TaskPage,
  type TaskSort,
  type TaskStats,
} from "./dashboard-utils";
import "./tasks.css";

const initialMessages: ChatMessage[] = [
  {
    role: "assistant",
    content:
      "I can add, update, sort, and find tasks. I will ask you to confirm before deleting anything.",
  },
];

function dateFromKey(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00.000Z`);
}

function dateKeyFromUTC(date: Date): string {
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

export default function Page() {
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const sessionUserId = session?.user.id;
  const accountTimeZone =
    session?.user.timezone ?? DEFAULT_APPLICATION_TIME_ZONE;
  const [accountToday, setAccountToday] = useState(() =>
    getCurrentDateInTimeZone(accountTimeZone)
  );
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
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [selectedConversationId, setSelectedConversationId] = useState("");
  const [conversationsLoading, setConversationsLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const [editDraft, setEditDraft] = useState({
    title: "",
    priority: "Medium" as Task["priority"],
    due: "",
    time: "",
    status: "To do" as Task["status"],
    tag: "",
    notes: "",
  });
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const taskUpdateLockRef = useRef(false);
  const [agentBusy, setAgentBusy] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [calendarMonth, setCalendarMonth] = useState(() =>
    dateFromKey(accountToday)
  );
  const [taskUpdatingId, setTaskUpdatingId] = useState<string | null>(null);
  const [selectedCalendarDay, setSelectedCalendarDay] = useState(accountToday);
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
  const conversationRequestVersionRef = useRef(0);
  const pendingAgentRequestRef = useRef<{
    conversationId: string;
    content: string;
    requestId: string;
  } | null>(null);

  // Reset calendar selection when the account or its timezone changes.
  useEffect(() => {
    if (!sessionUserId) return;

    const today = getCurrentDateInTimeZone(accountTimeZone);
    setAccountToday(today);
    setCalendarMonth(dateFromKey(today));
    setSelectedCalendarDay(today);

    const interval = window.setInterval(() => {
      setAccountToday(getCurrentDateInTimeZone(accountTimeZone));
    }, 60_000);

    return () => window.clearInterval(interval);
  }, [sessionUserId, accountTimeZone]);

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

  const loadConversation = useCallback(async (conversationId: string) => {
    const requestVersion = ++conversationRequestVersionRef.current;
    setSelectedConversationId(conversationId);
    setMessages([]);
    setConversationsLoading(true);
    try {
      const response = await fetch(`/api/agent/conversations/${conversationId}`);
      const result = (await response.json()) as {
        id: string;
        title: string;
        updatedAt: string;
        messages: ChatMessage[];
        error?: string;
      };
      if (!response.ok) throw new Error(result.error ?? "Could not load conversation.");
      if (requestVersion !== conversationRequestVersionRef.current) return null;
      setConversations((current) =>
        current
          .map((conversation) =>
            conversation.id === result.id
              ? { id: result.id, title: result.title, updatedAt: result.updatedAt }
              : conversation
          )
          .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      );
      setMessages(result.messages.length ? result.messages : initialMessages);
      setError("");
      return result.messages;
    } catch (cause) {
      if (requestVersion === conversationRequestVersionRef.current) {
        setMessages(initialMessages);
        setError(cause instanceof Error ? cause.message : "Could not load conversation.");
      }
      return null;
    } finally {
      if (requestVersion === conversationRequestVersionRef.current) {
        setConversationsLoading(false);
      }
    }
  }, []);

  const createConversation = useCallback(async () => {
    const requestVersion = ++conversationRequestVersionRef.current;
    setConversationsLoading(true);
    try {
      const response = await fetch("/api/agent/conversations", { method: "POST" });
      const result = (await response.json()) as ConversationSummary & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not create conversation.");
      if (requestVersion !== conversationRequestVersionRef.current) return null;
      setConversations((current) => [
        result,
        ...current.filter((conversation) => conversation.id !== result.id),
      ]);
      await loadConversation(result.id);
      return result.id;
    } catch (cause) {
      if (requestVersion === conversationRequestVersionRef.current) {
        setError(cause instanceof Error ? cause.message : "Could not create conversation.");
        setConversationsLoading(false);
      }
      return null;
    }
  }, [loadConversation]);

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

  useEffect(() => {
    const requestVersion = ++conversationRequestVersionRef.current;
    if (!sessionUserId) {
      setConversations([]);
      setSelectedConversationId("");
      setMessages(initialMessages);
      setConversationsLoading(false);
      return;
    }

    setConversationsLoading(true);
    async function loadConversations() {
      try {
        const response = await fetch("/api/agent/conversations");
        const result = (await response.json()) as ConversationSummary[] & { error?: string };
        if (!response.ok) throw new Error(result.error ?? "Could not load conversations.");
        if (requestVersion !== conversationRequestVersionRef.current) return;
        setConversations(result);
        if (result.length) {
          await loadConversation(result[0].id);
        } else {
          setSelectedConversationId("");
          setMessages(initialMessages);
          setConversationsLoading(false);
        }
      } catch (cause) {
        if (requestVersion === conversationRequestVersionRef.current) {
          setError(cause instanceof Error ? cause.message : "Could not load conversations.");
          setConversationsLoading(false);
        }
      }
    }
    void loadConversations();
    return () => {
      conversationRequestVersionRef.current += 1;
    };
  }, [loadConversation, sessionUserId]);

  const refreshDashboard = useCallback(async () => {
    await Promise.all([loadTasks(), loadStats(), loadCalendar()]);
  }, [loadCalendar, loadStats, loadTasks]);

  function openTaskEditor(task: Task) {
    setEditDraft({
      title: task.title,
      priority: task.priority,
      due: task.due,
      time: task.time,
      status: task.status,
      tag: task.tag,
      notes: task.notes,
    });

    setEditingTask(task);
  }

  async function toggleTask(task: Task) {
    if (taskUpdateLockRef.current) return;

    taskUpdateLockRef.current = true;
    setTaskUpdatingId(task.id);
    setError("");

    try {
      const response = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: task.status === "Done" ? "To do" : "Done",
        }),
      });

      const result = (await response.json()) as { error?: string };

      if (!response.ok) {
        throw new Error(result.error ?? "Could not update task.");
      }

      await refreshDashboard();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not update task."
      );
    } finally {
      taskUpdateLockRef.current = false;
      setTaskUpdatingId(null);
    }
  }

  async function saveTaskEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!editingTask || taskUpdateLockRef.current) return;

    taskUpdateLockRef.current = true;
    setTaskUpdatingId(editingTask.id);
    setError("");

    try {
      const response = await fetch(`/api/tasks/${editingTask.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editDraft),
      });

      const result = (await response.json()) as { error?: string };

      if (!response.ok) {
        throw new Error(result.error ?? "Could not update task.");
      }

      setEditingTask(null);
      await refreshDashboard();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not update task."
      );
    } finally {
      taskUpdateLockRef.current = false;
      setTaskUpdatingId(null);
    }
  }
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
    if (!content || agentBusy || conversationsLoading) return;

    setAgentBusy(true);
    setError("");
    let conversationId = selectedConversationId;
    let requestId: string | undefined;
    let responseCode: string | undefined;

    try {
      if (!conversationId) {
        const createdId = await createConversation();
        if (!createdId) throw new Error("Could not create a conversation.");
        conversationId = createdId;
      }

      const pendingRequest = pendingAgentRequestRef.current;
      const unresolvedTurn = [...messages].reverse().find(
        (message) =>
          message.role === "user" &&
          message.content === content &&
          message.requestId &&
          message.turnStatus !== "completed"
      );
      requestId =
        pendingRequest?.conversationId === conversationId &&
          pendingRequest.content === content
          ? pendingRequest.requestId
          : unresolvedTurn?.requestId ?? crypto.randomUUID();
      pendingAgentRequestRef.current = {
        conversationId,
        content,
        requestId,
      };

      setMessages((current) => [
        ...current,
        { role: "user", content, requestId, turnStatus: "in_progress" },
      ]);
      setDraft("");
      const response = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "message",
          conversationId,
          requestId,
          content,
        }),
      });
      const result = (await response.json()) as AgentResponse & {
        requestStatus?: "in_progress" | "completed" | "failed";
        code?: string;
      };
      responseCode = result.code;
      if (!response.ok) {
        if (result.requestStatus === "completed") {
          pendingAgentRequestRef.current = null;
        }
        throw new Error(
          getAgentErrorMessage(response.status, result.code, result.error)
        );
      }

      pendingAgentRequestRef.current = null;
      await loadConversation(conversationId);
      if (result.taskSort) {
        setTaskSort(result.taskSort);
      } else {
        await Promise.all([loadTasks(), loadStats(), loadCalendar()]);
      }
    } catch (cause) {
      const storedMessages = conversationId
        ? await loadConversation(conversationId)
        : null;
      const { requestWasStored } = getStoredAgentFailureState(
        storedMessages,
        requestId,
        content
      );
      if (
        shouldRefreshDashboardAfterAgentFailure(
          storedMessages,
          requestId,
          content,
          responseCode
        )
      ) {
        await refreshDashboard();
      }
      if (!requestWasStored) {
        setMessages((current) => [
          ...current,
          {
            role: "assistant",
            content:
              cause instanceof Error ? cause.message : "Could not reach the agent.",
          },
        ]);
      }
    } finally {
      setAgentBusy(false);
    }
  }

  async function confirmDeletion(confirmation: Confirmation) {
    if (!selectedConversationId) return;
    setAgentBusy(true);
    try {
      const response = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "confirm_delete",
          conversationId: selectedConversationId,
          confirmationToken: confirmation.token,
        }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not delete task");

      await loadConversation(selectedConversationId);
      await refreshDashboard();
    } catch (cause) {
      await loadConversation(selectedConversationId);
      setError(cause instanceof Error ? cause.message : "Could not delete task.");
    } finally {
      setAgentBusy(false);
    }
  }

  async function cancelDeletion(token: string) {
    if (!selectedConversationId) return;
    setAgentBusy(true);
    try {
      const response = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "cancel_delete",
          conversationId: selectedConversationId,
          confirmationToken: token,
        }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not cancel deletion.");
      await loadConversation(selectedConversationId);
    } catch (cause) {
      await loadConversation(selectedConversationId);
      setError(cause instanceof Error ? cause.message : "Could not cancel deletion.");
    } finally {
      setAgentBusy(false);
    }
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
        .map((row) => row.map(escapeCsvCell).join(","))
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
    const next = new Date(
      Date.UTC(
        calendarMonth.getUTCFullYear(),
        calendarMonth.getUTCMonth() + amount,
        1
      )
    );
    setCalendarMonth(next);
    setSelectedCalendarDay(dateKeyFromUTC(next));
  }

  function movePlanner(amount: number) {
    const selected = dateFromKey(selectedCalendarDay);

    if (calendarView === "Monthly") {
      selected.setUTCDate(1);
      selected.setUTCMonth(selected.getUTCMonth() + amount);
    } else {
      const daysToMove = amount * (calendarView === "Weekly" ? 7 : 1);
      selected.setUTCDate(selected.getUTCDate() + daysToMove);
    }

    setCalendarMonth(
      new Date(
        Date.UTC(
          selected.getUTCFullYear(),
          selected.getUTCMonth(),
          1
        )
      )
    );

    setSelectedCalendarDay(dateKeyFromUTC(selected));
  }

  function changeWaterIntake(amount: number) {
    const next = amount > 0 ? [...waterEntries, amount] : waterEntries.slice(0, -1);
    const currentDay = localDateKey(new Date());
    setWaterDay(currentDay);
    setWaterEntries(next);
    localStorage.setItem(WATER_STORAGE_KEY, JSON.stringify({ date: currentDay, entries: next }));
  }

  const today = getCurrentDateInTimeZone(accountTimeZone);
  const waterTotal = waterEntries.reduce((sum, amount) => sum + amount, 0);
  const waterPercent = Math.min(100, Math.round((waterTotal / WATER_GOAL_ML) * 100));
  const waterRemaining = Math.max(0, WATER_GOAL_ML - waterTotal);
  const categories = taskStats?.categories ?? [];
  const calendarTasksByDate = groupTasksByDate(calendarTasks);
  const calendarDays = buildCalendarDays(
    calendarMonth,
    calendarTasksByDate,
    today,
    selectedCalendarDay
  );
  const selectedDayTasks = sortTasksForDisplay(
    calendarTasksByDate.get(selectedCalendarDay) ?? []
  );
  const selectedDate = dateFromKey(selectedCalendarDay);
  const plannerDays = buildPlanner(
    calendarView,
    selectedCalendarDay,
    calendarTasksByDate
  );
  const plannerTitle = calendarView === "Daily"
    ? selectedDate.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })
    : calendarView === "Weekly"
      ? `${plannerDays[0]?.date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })} – ${plannerDays[6]?.date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}`
      : selectedDate.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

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
            {editingTask && (
              <section className="dashboard-card tf-edit-card" aria-labelledby="edit-task-title">
                <div className="tf-section-heading">
                  <div>
                    <p className="tf-kicker">TASK MANAGEMENT</p>
                    <h2 id="edit-task-title">Edit task</h2>
                  </div>
                  <button
                    type="button"
                    className="tf-icon-button"
                    onClick={() => setEditingTask(null)}
                    disabled={taskUpdatingId !== null}
                  >
                    Cancel
                  </button>
                </div>

                <form onSubmit={saveTaskEdit} className="tf-edit-form">
                  <label>
                    Task title
                    <input
                      value={editDraft.title}
                      onChange={(event) =>
                        setEditDraft((current) => ({ ...current, title: event.target.value }))
                      }
                      required
                      maxLength={200}
                    />
                  </label>

                  <label>
                    Priority
                    <select
                      value={editDraft.priority}
                      onChange={(event) =>
                        setEditDraft((current) => ({
                          ...current,
                          priority: event.target.value as Task["priority"],
                        }))
                      }
                    >
                      {["Urgent", "High", "Medium", "Low"].map((priority) => (
                        <option key={priority} value={priority}>{priority}</option>
                      ))}
                    </select>
                  </label>

                  <label>
                    Due date
                    <input
                      type="date"
                      value={editDraft.due}
                      onChange={(event) =>
                        setEditDraft((current) => ({ ...current, due: event.target.value }))
                      }
                    />
                  </label>

                  <label>
                    Time
                    <input
                      type="time"
                      value={editDraft.time}
                      onChange={(event) =>
                        setEditDraft((current) => ({ ...current, time: event.target.value }))
                      }
                    />
                  </label>

                  <label>
                    Status
                    <select
                      value={editDraft.status}
                      onChange={(event) =>
                        setEditDraft((current) => ({
                          ...current,
                          status: event.target.value as Task["status"],
                        }))
                      }
                    >
                      {["To do", "In progress", "Done"].map((status) => (
                        <option key={status} value={status}>{status}</option>
                      ))}
                    </select>
                  </label>

                  <label>
                    Category
                    <input
                      value={editDraft.tag}
                      onChange={(event) =>
                        setEditDraft((current) => ({ ...current, tag: event.target.value }))
                      }
                      maxLength={100}
                    />
                  </label>

                  <label className="tf-edit-notes">
                    Notes
                    <textarea
                      value={editDraft.notes}
                      onChange={(event) =>
                        setEditDraft((current) => ({ ...current, notes: event.target.value }))
                      }
                      rows={3}
                      maxLength={2000}
                    />
                  </label>

                  <div className="tf-edit-actions">
                    <button type="button" onClick={() => setEditingTask(null)} disabled={taskUpdatingId !== null}>
                      Cancel
                    </button>
                    <button type="submit" disabled={taskUpdatingId !== null || !editDraft.title.trim()}>
                      {taskUpdatingId === editingTask.id ? "Saving…" : "Save changes"}
                    </button>
                  </div>
                </form>
              </section>
            )}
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
                        <h2>{calendarMonth.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}</h2>
                        <div><button type="button" onClick={() => moveCalendarMonth(-1)} aria-label="Previous month">‹</button><button type="button" onClick={() => moveCalendarMonth(1)} aria-label="Next month">›</button></div>
                      </div>
                      <div className="tf-mini-weekdays">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => <span key={day}>{day}</span>)}</div>
                      <div className="tf-mini-days">
                        {calendarDays.map((day) => (
                          <button key={day.key} type="button" onClick={() => { setSelectedCalendarDay(day.key); if (!day.inMonth) setCalendarMonth(new Date(Date.UTC(day.date.getUTCFullYear(), day.date.getUTCMonth(), 1))); }} className={`${day.inMonth ? "" : "outside"} ${day.isToday ? "today" : ""} ${selectedCalendarDay === day.key ? "selected" : ""}`} aria-label={`${day.key}${day.taskCount ? `, ${day.taskCount} open tasks` : ""}`}>
                            {day.date.getUTCDate()}{day.taskCount > 0 && <i />}
                          </button>
                        ))}
                      </div>
                    </section>

                    <section className="tf-side-list dashboard-card">
                      <div className="tf-side-title"><h2>{selectedCalendarDay === today ? "Today’s tasks" : formatDate(selectedCalendarDay)}</h2><span>{selectedDayTasks.length}</span></div>
                      {selectedDayTasks.length ? selectedDayTasks.slice(0, 6).map((task) => (
                        <button className={`tf-side-task ${task.status === "Done" ? "is-done" : ""}`} key={task.id} type="button" onClick={() => void toggleTask(task)}>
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
                      <div className="tf-schedule-controls"><button type="button" onClick={() => { setCalendarView("Weekly"); setSelectedCalendarDay(today); setCalendarMonth(dateFromKey(today)); }}>Today</button><button type="button" onClick={() => movePlanner(-1)} aria-label="Previous period">‹</button><button type="button" onClick={() => movePlanner(1)} aria-label="Next period">›</button></div>
                    </div>
                    <div className={`tf-planner-grid view-${calendarView.toLowerCase()}`}>
                      {calendarView !== "Monthly" && plannerDays.map((day) => (
                        <div className={`tf-planner-day ${day.key === today ? "is-today" : ""} ${day.key === selectedCalendarDay ? "is-selected" : ""}`} key={day.key}>
                          <button className="tf-day-heading" type="button" onClick={() => setSelectedCalendarDay(day.key)}><span>{day.date.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })}</span><strong>{day.date.getUTCDate()}</strong></button>
                          <div className="tf-day-events">
                            {day.tasks.length ? day.tasks.map((task) => (
                              <button type="button" key={task.id} className={`tf-event-card event-${getTaskColorIndex(task.id)} ${task.status === "Done" ? "is-done" : ""}`} onClick={() => void toggleTask(task)} title={`${task.title} · ${task.priority} · ${task.status}`}>
                                <strong>{task.title}</strong><span>{task.time ? `${formatTime(task.time)} · ` : ""}{task.priority} · {task.status}</span>
                              </button>
                            )) : <span className="tf-no-events">No tasks</span>}
                          </div>
                        </div>
                      ))}
                      {calendarView === "Monthly" && <><div className="tf-month-weekdays">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => <span key={day}>{day}</span>)}</div>{plannerDays.map((day) => <div key={day.key} className={`tf-month-day ${day.inMonth ? "" : "outside"} ${day.key === today ? "is-today" : ""} ${day.key === selectedCalendarDay ? "is-selected" : ""}`} onClick={() => setSelectedCalendarDay(day.key)}><button type="button" onClick={() => setSelectedCalendarDay(day.key)}>{day.date.getUTCDate()}</button>{day.tasks.map((task) => <button className={`tf-month-event event-${getTaskColorIndex(task.id)} ${task.status === "Done" ? "is-done" : ""}`} key={task.id} type="button" title={`${task.title}${task.time ? ` · ${formatTime(task.time)}` : ""}`} onClick={() => void toggleTask(task)}><strong>{task.title}</strong><span>{task.time ? `${formatTime(task.time)} · ` : ""}{task.priority} · {task.status}</span></button>)}</div>)}</>}
                    </div>
                    {taskStats?.datedTaskCount === 0 && <div className="tf-empty-calendar">No due dates yet. Add a due date to place a task on this calendar.</div>}
                  </section>
                </div>


                <section className={`tf-bottom-grid tf-work-grid ${showTasksPanel !== showAssistantPanel ? "single-panel" : ""}`} hidden={!showTasksPanel && !showAssistantPanel}>
                  {showTasksPanel && (
                    <TaskListPanel
                      tasks={tasks}
                      taskTotal={taskTotal}
                      taskNextCursor={taskNextCursor}
                      taskListLoading={taskListLoading}
                      taskUpdatingId={taskUpdatingId}
                      searchTerm={searchTerm}
                      onSearch={setSearchTerm}
                      onLoadMore={() => void loadTasks(true)}
                      onToggleTask={(task) => void toggleTask(task)}
                      onEditTask={openTaskEditor} />
                  )}
                  {showAssistantPanel && (
                    <AssistantPanel
                      messages={messages}
                      conversations={conversations}
                      selectedConversationId={selectedConversationId}
                      conversationsLoading={conversationsLoading}
                      agentBusy={agentBusy}
                      draft={draft}
                      chatLogRef={chatLogRef}
                      chatInputRef={chatInputRef}
                      onDraft={setDraft}
                      onSubmit={submitChat}
                      onSelectConversation={(conversationId) => void loadConversation(conversationId)}
                      onNewConversation={() => void createConversation()}
                      onConfirmDeletion={(confirmation) => void confirmDeletion(confirmation)}
                      onCancelDeletion={(token) => void cancelDeletion(token)}
                    />
                  )}
                </section>

              </>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
