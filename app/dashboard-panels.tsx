
import type { FormEvent, RefObject } from "react";
import {
  formatDate,
  formatTime,
  type ChatMessage,
  type Confirmation,
  type ConversationSummary,
  type Task,
} from "./dashboard-utils";

export function TaskListPanel({
  tasks,
  taskTotal,
  taskNextCursor,
  taskListLoading,
  taskUpdatingId,
  searchTerm,
  onSearch,
  onLoadMore,
  onToggleTask,
  onEditTask,
  onClose,
}: {
  tasks: Task[];
  taskTotal: number;
  taskNextCursor: string | null;
  taskListLoading: boolean;
  taskUpdatingId: string | null;
  searchTerm: string;
  onSearch: (value: string) => void;
  onLoadMore: () => void;
  onToggleTask: (task: Task) => void;
  onEditTask: (task: Task) => void;
  onClose: () => void;
}) {
  return (
    <article className="dashboard-card task-list-card" id="all-tasks">
      <div className="tf-section-heading">
        <div>
          <p className="tf-kicker">TASK DATABASE</p>
          <h2>All tasks</h2>
        </div>
        <input
          className="tf-search"
          type="search"
          value={searchTerm}
          onChange={(event) => onSearch(event.target.value)}
          placeholder="Search tasks"
          aria-label="Search tasks"
        />
        <span>{tasks.length} of {taskTotal} shown</span>
        <button type="button" className="tf-close-button" onClick={onClose} aria-label="Close task list">×</button>
      </div>

      <div className="tf-table-scroll">
        <table>
          <thead>
            <tr>
              <th aria-label="Complete" />
              <th>Task</th>
              <th>Priority</th>
              <th>Due date</th>
              <th>Time</th>
              <th>Status</th>
              <th>Category</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((task) => (
              <tr
                key={task.id}
                className={task.status === "Done" ? "done" : ""}
              >
                <td>
                  <input
                    type="checkbox"
                    checked={task.status === "Done"}
                    disabled={taskUpdatingId !== null}
                    onChange={() => onToggleTask(task)}
                    aria-label={`Mark ${task.title} ${
                      task.status === "Done" ? "to do" : "done"
                    }`}
                  />
                </td>
                <td className="task-title">{task.title}</td>
                <td>
                  <span className={`pill p-${task.priority.replace(" ", "")}`}>
                    {task.priority}
                  </span>
                </td>
                <td>{formatDate(task.due)}</td>
                <td>{task.time ? formatTime(task.time) : "-"}</td>
                <td>
                  <span className={`pill s-${task.status.replace(" ", "")}`}>
                    {task.status}
                  </span>
                </td>
                <td>{task.tag || "-"}</td>
                <td>
                  <button
                    className="tf-icon-button"
                    type="button"
                    onClick={() => onEditTask(task)}
                    disabled={taskUpdatingId !== null}
                    aria-label={`Edit ${task.title}`}
                  >
                    Edit
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {!tasks.length && (
          <div className="empty">
            {taskTotal
              ? "No tasks match this search or list."
              : "No tasks yet. Add one with the assistant."}
          </div>
        )}
      </div>

      {taskNextCursor && (
        <button
          className="tf-export"
          type="button"
          onClick={onLoadMore}
          disabled={taskListLoading}
        >
          {taskListLoading ? "Loading…" : "Load more tasks"}
        </button>
      )}
    </article>
  );
}

export function AssistantPanel({
  messages,
  conversations,
  selectedConversationId,
  conversationsLoading,
  agentBusy,
  draft,
  chatLogRef,
  chatInputRef,
  onDraft,
  onSubmit,
  onSelectConversation,
  onNewConversation,
  onConfirmDeletion,
  onCancelDeletion,
  onClose,
}: {
  messages: ChatMessage[];
  conversations: ConversationSummary[];
  selectedConversationId: string;
  conversationsLoading: boolean;
  agentBusy: boolean;
  draft: string;
  chatLogRef: RefObject<HTMLDivElement | null>;
  chatInputRef: RefObject<HTMLTextAreaElement | null>;
  onDraft: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onSelectConversation: (conversationId: string) => void;
  onNewConversation: () => void;
  onConfirmDeletion: (confirmation: Confirmation) => void;
  onCancelDeletion: (token: string) => void;
  onClose: () => void;
}) {
  return (
    <section
      className="chat-panel tf-chat"
      id="chat-assistant"
      aria-label="AI task assistant"
    >
      <div className="chat-heading">
        <div className="agent-mark">A</div>
        <div>
          <h2>AI assistant</h2>
          <p>Groq · OpenRouter fallback · PostgreSQL</p>
        </div>

        <div className="chat-conversation-controls">
          <label className="visually-hidden" htmlFor="conversation-select">
            Conversation
          </label>
          <select
            id="conversation-select"
            value={selectedConversationId}
            onChange={(event) => onSelectConversation(event.target.value)}
            disabled={
              conversationsLoading || agentBusy || !conversations.length
            }
          >
            {!conversations.length && (
              <option value="">New conversation</option>
            )}
            {conversations.map((conversation) => (
              <option key={conversation.id} value={conversation.id}>
                {conversation.title}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onNewConversation}
            disabled={conversationsLoading || agentBusy}
          >
            New
          </button>
        </div>

        <span className="online-dot" />
        <button type="button" className="tf-close-button tf-chat-close" onClick={onClose} aria-label="Close assistant">×</button>
      </div>

      <div className="chat-log" ref={chatLogRef} aria-live="polite">
        {messages.map((message, index) => (
          <div
            className={`chat-message ${
              message.role === "user" ? "from-user" : "from-assistant"
            }`}
            key={message.id ?? `${message.role}-${index}`}
          >
            <p>{message.content}</p>

            {message.confirmation && (
              <div className="delete-confirmation">
                <p>Delete “{message.confirmation.title}”?</p>
                <div>
                  <button
                    className="confirm-button"
                    type="button"
                    disabled={agentBusy}
                    onClick={() =>
                      onConfirmDeletion(message.confirmation as Confirmation)
                    }
                  >
                    Confirm delete
                  </button>
                  <button
                    className="cancel-button"
                    type="button"
                    disabled={agentBusy}
                    onClick={() =>
                      onCancelDeletion(message.confirmation!.token)
                    }
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}

        {agentBusy && <div className="typing">Working on it...</div>}
      </div>

      <form className="chat-form" onSubmit={onSubmit}>
        <label className="visually-hidden" htmlFor="chat-command">
          Message the AI assistant
        </label>
        <textarea
          id="chat-command"
          ref={chatInputRef}
          value={draft}
          onChange={(event) => onDraft(event.target.value)}
          placeholder="Ask, add tasks with dates or times, update, or sort..."
          rows={2}
          maxLength={2000}
          disabled={agentBusy || conversationsLoading}
        />
        <button
          type="submit"
          disabled={agentBusy || conversationsLoading || !draft.trim()}
        >
          Send
        </button>
        <span>Deletes always need your confirmation.</span>
      </form>
    </section>
  );
}
