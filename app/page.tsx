"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import dynamic from "next/dynamic";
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
  getTimeOfDayInTimeZone,
} from "../lib/application-timezone.mjs";
import { AssistantPanel, TaskListPanel } from "./dashboard-panels";
import { WeatherCard } from "./weather-card";
import {
  buildCalendarDays,
  buildPlanner,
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

type ThemeMode = "light" | "night";
type DashboardView = "dashboard" | "tasks" | "calendar" | "assistant";
const THEME_MODE_STORAGE_KEY = "todo-agent-theme-mode";

const AnimatedSkyBackground = dynamic(
  () => import("./animated-sky-background"),
  { ssr: false }
);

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
  const [timeOfDay, setTimeOfDay] = useState<"morning" | "evening">("morning");
  const [themeMode, setThemeMode] = useState<ThemeMode>("light");
  const [themePreferenceError, setThemePreferenceError] = useState("");
  const [clockLabel, setClockLabel] = useState("");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [calendarTasks, setCalendarTasks] = useState<Task[]>([]);
  const [taskStats, setTaskStats] = useState<TaskStats | null>(null);
  const [taskTotal, setTaskTotal] = useState(0);
  const [taskNextCursor, setTaskNextCursor] = useState<string | null>(null);
  const [taskListLoading, setTaskListLoading] = useState(false);
  const [taskSort, setTaskSort] = useState<TaskSort | null>(null);
  const [loading, setLoading] = useState(true);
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
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddDraft, setQuickAddDraft] = useState({
    title: "",
    due: accountToday,
    priority: "Medium" as Task["priority"],
  });
  const [quickAdding, setQuickAdding] = useState(false);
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
  const [activeView, setActiveView] = useState<DashboardView>("dashboard");
  const [waterEntries, setWaterEntries] = useState<number[]>([]);
  const [waterDay, setWaterDay] = useState(() => localDateKey(new Date()));
  const mainContentRef = useRef<HTMLElement>(null);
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

  useEffect(() => {
    try {
      const savedMode = localStorage.getItem(THEME_MODE_STORAGE_KEY);
      if (savedMode === "light" || savedMode === "night") {
        setThemeMode(savedMode);
      } else if (savedMode === "auto") {
        localStorage.setItem(THEME_MODE_STORAGE_KEY, "light");
      }
    } catch (cause) {
      console.warn("Could not access the saved theme preference.", cause);
      setThemePreferenceError("Could not access the saved theme preference.");
    }
  }, []);

  function changeThemeMode(mode: ThemeMode) {
    setThemeMode(mode);
    setThemePreferenceError("");
    try {
      localStorage.setItem(THEME_MODE_STORAGE_KEY, mode);
    } catch (cause) {
      console.warn("Could not save the theme preference.", cause);
      setThemePreferenceError("Theme preference could not be saved.");
    }
  }

  // Reset calendar selection when the account or its timezone changes.
  useEffect(() => {
    if (!sessionUserId) return;

    const today = getCurrentDateInTimeZone(accountTimeZone);
    setAccountToday(today);
    setTimeOfDay(getTimeOfDayInTimeZone(accountTimeZone));
    const updateClock = () =>
      setClockLabel(
        new Intl.DateTimeFormat("en-US", {
          timeZone: accountTimeZone,
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        }).format(new Date())
      );
    updateClock();
    setCalendarMonth(dateFromKey(today));
    setSelectedCalendarDay(today);

    const interval = window.setInterval(() => {
      setAccountToday(getCurrentDateInTimeZone(accountTimeZone));
      setTimeOfDay(getTimeOfDayInTimeZone(accountTimeZone));
      updateClock();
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

  async function createQuickTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = quickAddDraft.title.trim();
    if (!title || quickAdding) return;

    setQuickAdding(true);
    setError("");

    try {
      const response = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          due: quickAddDraft.due,
          priority: quickAddDraft.priority,
          time: "",
          status: "To do",
          tag: "",
          notes: "",
        }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not add task.");

      setQuickAddDraft((current) => ({
        ...current,
        title: "",
        due: selectedCalendarDay,
      }));
      setQuickAddOpen(false);
      await refreshDashboard();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add task.");
    } finally {
      setQuickAdding(false);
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

  function submitQuickCommand(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.trim()) return;
    openAssistant();
    void sendCommand(draft);
  }

  function navigateToView(view: DashboardView) {
    setActiveView(view);
    mainContentRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }

  function startNewTask() {
    setQuickAddDraft((current) => ({
      ...current,
      due: selectedCalendarDay || accountToday,
    }));
    setQuickAddOpen(true);
    window.setTimeout(() => {
      document.getElementById("quick-task-title")?.focus();
    }, 0);
  }

  function openAssistant() {
    navigateToView("assistant");
    window.setTimeout(() => {
      chatInputRef.current?.focus({ preventScroll: true });
    }, 0);
  }

  function openTaskList() {
    navigateToView("tasks");
  }

  function generatePlan() {
    void sendCommand(
      "Generate a practical daily plan from my open tasks, prioritizing overdue and urgent work. Suggest an order and time blocks, but do not change or create tasks."
    );
    openAssistant();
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
  const todayLabel = dateFromKey(today).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  const activeTimeOfDay = themeMode === "light" ? "morning" : "evening";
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
    <div className="app dashboard-app" data-time-of-day={activeTimeOfDay}>
      <div className="app-shell tf-shell">
        <AnimatedSkyBackground timeOfDay={activeTimeOfDay} />
        <aside className="sidebar tf-rail">
          <button type="button" className="tf-brand-mark" onClick={() => navigateToView("dashboard")} aria-label="Dashboard home">T</button>
          <nav className="tf-rail-nav" aria-label="Main navigation">
            <button type="button" className={`tf-rail-link ${activeView === "dashboard" ? "is-active" : ""}`} onClick={() => navigateToView("dashboard")} aria-label="Dashboard" aria-current={activeView === "dashboard" ? "page" : undefined}>⌂</button>
            <button type="button" className={`tf-rail-link ${activeView === "tasks" ? "is-active" : ""}`} onClick={openTaskList} aria-label="Task list" aria-current={activeView === "tasks" ? "page" : undefined}>☷</button>
            <button type="button" className={`tf-rail-link ${activeView === "calendar" ? "is-active" : ""}`} onClick={() => navigateToView("calendar")} aria-label="Calendar" aria-current={activeView === "calendar" ? "page" : undefined}>▦</button>
            <button type="button" className={`tf-rail-link ${activeView === "assistant" ? "is-active" : ""}`} onClick={openAssistant} aria-label="AI assistant" aria-current={activeView === "assistant" ? "page" : undefined}>✉</button>
          </nav>
          <button type="button" className="tf-rail-bottom" onClick={() => void refreshDashboard()} aria-label="Refresh tasks">↻</button>
          <div className="tf-profile-rail">
            <ProfileMenu
              name={session.user.name}
              email={session.user.email}
              timezone={session.user.timezone}
            />
          </div>
        </aside>

        <div className="main-column tf-main-column">
          <header className="tf-topbar">
            <div className="tf-top-actions">
              {(error || loading) && (
                <span className="tf-connection">
                  <i className={error ? "offline" : ""} />
                  {error ? "Offline" : "Loading"}
                </span>
              )}
              <button className="tf-export" type="button" onClick={generatePlan} disabled={agentBusy}>Plan today</button>
              <button className="tf-icon-button" type="button" onClick={() => void refreshDashboard()} aria-label="Refresh">↻</button>
            </div>
            <div className="tf-theme-picker">
              <button
                className="tf-theme-toggle"
                type="button"
                aria-label={`Switch to ${themeMode === "light" ? "night" : "light"} mode`}
                title={`Switch to ${themeMode === "light" ? "night" : "light"} mode`}
                onClick={() => changeThemeMode(themeMode === "light" ? "night" : "light")}
              >
                <span aria-hidden="true">{themeMode === "light" ? "☾" : "☀"}</span>
                {themeMode === "light" ? "Night" : "Light"}
              </button>
              {themePreferenceError && <span role="alert">{themePreferenceError}</span>}
            </div>
          </header>

          <main ref={mainContentRef} className="dashboard-main tf-dashboard">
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
            <div hidden={activeView !== "dashboard"}>
            <div className="tf-hero-row">
            <section className="tf-heading-row">
              <div className="tf-welcome-copy">
                <h1>Good {timeOfDay}, {session.user.name.split(" ")[0] || "there"} <span aria-hidden="true">👋</span></h1>
                <p>{todayLabel} · Keep your day moving, one task at a time.</p>
              </div>
              <div className="tf-clock-block" aria-label={`Local time ${clockLabel || "loading"}`}>
                <strong>{clockLabel || "—:—"}</strong>
                <span>{todayLabel}</span>
              </div>
              <button className="tf-add-button" type="button" onClick={startNewTask}><span>+</span> Add task</button>
            </section>
            <WeatherCard />
            </div>

            <form className="tf-command-bar" onSubmit={submitQuickCommand}>
              <span className="tf-command-icon" aria-hidden="true">⌕</span>
              <label className="visually-hidden" htmlFor="dashboard-command">Ask the assistant</label>
              <input
                id="dashboard-command"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Ask your assistant or try “Add a task for tomorrow”…"
                maxLength={2000}
                disabled={agentBusy || conversationsLoading}
              />
              <kbd>↵</kbd>
              <button type="submit" disabled={agentBusy || conversationsLoading || !draft.trim()}>
                {agentBusy ? "Working…" : "Ask assistant"}
              </button>
            </form>

            {quickAddOpen && (
              <form className="tf-quick-add dashboard-card" onSubmit={createQuickTask}>
                <div className="tf-quick-add-heading">
                  <div>
                    <p className="tf-kicker">QUICK ADD</p>
                    <h2>What needs to get done?</h2>
                  </div>
                  <button
                    type="button"
                    className="tf-close-button"
                    onClick={() => setQuickAddOpen(false)}
                    aria-label="Close quick add"
                  >
                    ×
                  </button>
                </div>
                <div className="tf-quick-add-fields">
                  <label>
                    <span>Task</span>
                    <input
                      id="quick-task-title"
                      value={quickAddDraft.title}
                      onChange={(event) =>
                        setQuickAddDraft((current) => ({
                          ...current,
                          title: event.target.value,
                        }))
                      }
                      placeholder="e.g. Review the project brief"
                      maxLength={200}
                      required
                    />
                  </label>
                  <label>
                    <span>Due date</span>
                    <input
                      type="date"
                      value={quickAddDraft.due}
                      onChange={(event) =>
                        setQuickAddDraft((current) => ({
                          ...current,
                          due: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label>
                      <span>Priority</span>
                    <select
                      value={quickAddDraft.priority}
                      onChange={(event) =>
                        setQuickAddDraft((current) => ({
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
                  <button type="submit" className="tf-quick-add-submit" disabled={quickAdding || !quickAddDraft.title.trim()}>
                    {quickAdding ? "Adding…" : "Add task"}
                  </button>
                </div>
              </form>
            )}

            <section className="tf-home-grid" aria-label="Daily overview">
              <article className="dashboard-card tf-access-card">
                <div className="tf-home-card-heading">
                  <div><p className="tf-kicker">GET THINGS DONE</p><h2>Quick access</h2></div>
                </div>
                <div className="tf-access-grid">
                  <button type="button" onClick={() => { setCalendarView("Weekly"); navigateToView("calendar"); }}><i>▦</i><span>Calendar</span><small>See your schedule</small></button>
                  <button type="button" onClick={openTaskList}><i>☷</i><span>All tasks</span><small>Search and edit</small></button>
                  <button type="button" onClick={openAssistant}><i>✦</i><span>AI assistant</span><small>Plan or ask</small></button>
                </div>
              </article>

              <article className="dashboard-card tf-today-card">
                <div className="tf-home-card-heading">
                  <div><p className="tf-kicker">YOUR FOCUS</p><h2>{selectedCalendarDay === today ? "Today’s to-do" : formatDate(selectedCalendarDay)}</h2></div>
                  <span className="tf-home-count">{selectedDayTasks.filter((task) => task.status === "Done").length}/{selectedDayTasks.length}</span>
                </div>
                <div className="tf-today-list">
                  {selectedDayTasks.length ? selectedDayTasks.slice(0, 4).map((task) => (
                    <button
                      className={`tf-side-task ${task.status === "Done" ? "is-done" : ""}`}
                      key={task.id}
                      type="button"
                      onClick={() => void toggleTask(task)}
                      disabled={taskUpdatingId !== null}
                    >
                      <i className={`tf-task-dot ${task.priority.toLowerCase()}`} />
                      <span>{task.title}</span>
                      {task.time && <small>{formatTime(task.time)}</small>}
                      <b>{task.status === "Done" ? "✓" : "○"}</b>
                    </button>
                  )) : <p className="tf-muted-note">No tasks due on this date. Enjoy the breathing room.</p>}
                </div>
                {selectedDayTasks.length > 4 && <button type="button" className="tf-more-tasks" onClick={() => { setCalendarView("Daily"); navigateToView("calendar"); }}>View all {selectedDayTasks.length} tasks</button>}
              </article>

              <section className="tf-water-widget tf-home-water" aria-label="Daily water tracker">
                <svg className="tf-water-glass" viewBox="0 0 80 140" role="img" aria-label={`${waterPercent}% of daily water goal`}>
                  <defs><clipPath id="water-glass-clip"><path d="M11 7 H69 L59 133 H21 Z" /></clipPath></defs>
                  <path d="M11 7 H69 L59 133 H21 Z" fill="#e9f2ff" stroke="#8cb8eb" strokeWidth="4" strokeLinejoin="round" />
                  <rect x="14" y={129 - (116 * waterPercent) / 100} width="52" height={(116 * waterPercent) / 100} fill="#4b95ef" clipPath="url(#water-glass-clip)" />
                </svg>
                <div className="tf-water-info">
                  <div className="tf-water-meta"><span>DAILY RESET · {waterPercent}%</span><button type="button" onClick={() => changeWaterIntake(-1)} disabled={!waterEntries.length} aria-label="Undo last water entry">↶</button></div>
                  <strong>{waterTotal.toLocaleString("en-US")} ml</strong>
                  <b>{waterRemaining.toLocaleString("en-US")} ml left</b>
                  <span className="tf-water-goal">Goal · {WATER_GOAL_ML.toLocaleString("en-US")} ml</span>
                </div>
                <div className="tf-water-actions" aria-label="Add water">
                  {[150, 250, 500].map((amount) => <button className={amount === 250 ? "featured" : ""} key={amount} type="button" onClick={() => changeWaterIntake(amount)}>+{amount}</button>)}
                </div>
              </section>
            </section>

            {error && <div className="err tf-error" role="alert"><span>{error}</span><button className="retry" type="button" onClick={() => void refreshDashboard()}>Retry</button></div>}
            </div>

            {activeView === "calendar" && (
              <section className="tf-page-view" aria-labelledby="calendar-view-title">
                <header className="tf-view-heading">
                  <div>
                    <h1 id="calendar-view-title">Calendar</h1>
                    <p>Browse your schedule by day, week, or month.</p>
                  </div>
                </header>
                {error && <div className="err tf-error" role="alert"><span>{error}</span><button className="retry" type="button" onClick={() => void refreshDashboard()}>Retry</button></div>}
            {loading && !tasks.length ? (
              <div className="dashboard-loading tf-loading" role="status">Loading your tasks…</div>
            ) : error && !tasks.length ? (
              <div className="dashboard-empty tf-loading">Your calendar could not load. Check the database connection and retry.</div>
            ) : (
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

                    <section className="tf-side-list tf-categories dashboard-card">
                      <div className="tf-side-title"><h2>Task lists</h2><button type="button" onClick={() => setSelectedCategory("")}>All</button></div>
                      <button type="button" className={`tf-category-row ${!selectedCategory ? "chosen" : ""}`} onClick={() => setSelectedCategory("")}><i /> All tasks <b>{taskStats?.totalTasks ?? 0}</b></button>
                      {categories.map((category, index) => <button type="button" key={category.tag} className={`tf-category-row ${selectedCategory === category.tag ? "chosen" : ""}`} onClick={() => setSelectedCategory(category.tag)}><i className={`category-color color-${index % 4}`} /> {category.tag}<b>{category.count}</b></button>)}
                      {!categories.length && <p className="tf-muted-note">Categories will appear here when your tasks have them.</p>}
                    </section>
                  </aside>

                  <section className={`tf-schedule dashboard-card ${calendarView === "Monthly" ? "is-monthly" : ""}`} aria-label={`${calendarView} task calendar`}>
                    <div className="tf-schedule-heading">
                      <div><p className="tf-kicker">TASK SCHEDULE</p><h2>{plannerTitle}</h2></div>
                      <nav className="tf-view-tabs" aria-label="Calendar view">
                        {(["Daily", "Weekly", "Monthly"] as const).map((view) => (
                          <button key={view} type="button" className={calendarView === view ? "active" : ""} onClick={() => setCalendarView(view)}>{view}</button>
                        ))}
                      </nav>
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
            )}
              </section>
            )}

            {activeView === "tasks" && (
              <section className="tf-page-view" aria-label="Tasks">
                {error && <div className="err tf-error" role="alert"><span>{error}</span><button className="retry" type="button" onClick={() => void refreshDashboard()}>Retry</button></div>}
                {loading && !tasks.length ? (
                  <div className="dashboard-loading tf-loading" role="status">Loading your tasks…</div>
                ) : error && !tasks.length ? (
                  <div className="dashboard-empty tf-loading">Your tasks could not load. Check the connection and retry.</div>
                ) : (
                  <section className="tf-bottom-grid tf-work-grid single-panel">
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
                      onEditTask={openTaskEditor}
                      onClose={() => navigateToView("dashboard")}
                    />
                  </section>
                )}
              </section>
            )}

            {activeView === "assistant" && (
              <section className="tf-bottom-grid tf-work-grid single-panel tf-page-view" aria-label="AI assistant">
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
                  onClose={() => navigateToView("dashboard")}
                />
              </section>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
