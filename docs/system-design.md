# Todo Agent Backend Design

## Overview

Todo Agent is a Next.js modular monolith. The browser, API routes, authentication, and task logic run in one Next.js application. PostgreSQL stores users, sessions, accounts, tasks, delete confirmations, and assistant rate-limit counters. Groq is the primary LLM provider. lib/agent-provider.mjs handles fallback to OpenRouter for connection errors and HTTP 408, 429, or 5xx responses. Resend delivers verification and password-reset emails.

## Components

```mermaid
flowchart LR
    Browser[Browser UI]
    AuthUI[AuthPanel and authClient]
    Page[Dashboard and useSession]
    AuthRoute[/api/auth/*]
    TasksRoute[/api/tasks]
    StatsRoute[/api/tasks/stats]
    CalendarRoute[/api/tasks/calendar]
    AgentRoute[/api/agent]
    Session[getSessionUser]
    BetterAuth[Better Auth]
    Agent[lib/agent.ts]
    Tools[lib/tools.ts]
    TaskModules[lib/tasks modules]
    Pool[PostgreSQL pool]
    DB[(PostgreSQL)]
    Provider[lib/agent-provider.mjs]
    Groq[Groq API]
    OpenRouter[OpenRouter API]
    Resend[Resend API]

    Browser --> AuthUI
    Browser --> Page
    AuthUI --> AuthRoute
    Page --> AuthRoute
    Page --> TasksRoute
    Page --> StatsRoute
    Page --> CalendarRoute
    Page --> AgentRoute
    AuthRoute --> BetterAuth
    TasksRoute --> Session
    StatsRoute --> Session
    CalendarRoute --> Session
    AgentRoute --> Session
    Session --> BetterAuth
    BetterAuth --> Pool
    Pool --> DB
    AgentRoute --> Agent
    Agent --> Provider
    Provider --> Groq
    Provider --> OpenRouter
    Agent --> Tools
    Tools --> TaskModules
    TaskModules --> Pool
    BetterAuth --> Resend
```

## Login and session flow

```mermaid
sequenceDiagram
    actor User
    participant UI as AuthPanel
    participant Client as Better Auth client
    participant Route as /api/auth/[...all]
    participant Auth as Better Auth
    participant DB as PostgreSQL

    User->>UI: Enter email and password
    UI->>Client: signIn.email(...)
    Client->>Route: POST /api/auth/sign-in/email
    Route->>Auth: Handle sign-in
    Auth->>DB: Find user and password account
    DB-->>Auth: User and password hash
    Auth->>Auth: Verify password
    Auth->>DB: Create session
    DB-->>Auth: Session stored
    Auth-->>Client: Success and session cookie
    Client-->>UI: Sign-in result
    UI->>Client: useSession()
    Client->>Route: GET /api/auth/get-session
    Route->>Auth: Read cookie and resolve session
    Auth->>DB: Load session and user
    DB-->>Auth: Session and user
    Auth-->>Client: Current session
```

Protected task and assistant routes call `getSessionUser()` in `lib/session.ts`. It reads request headers and asks Better Auth for the session. No session returns HTTP 401.

## Task list request

1. The task panel requests `GET /api/tasks?limit=50`, then follows `nextCursor` as the user asks to load more.
2. `app/api/tasks/route.ts` checks the session with `getSessionUser()`.
3. The route validates pagination, search, category, and sort options, then calls `getTasks(user.id, cursor, limit, options)`.
4. The repository retrieves the requested page and matching count, scoped to the authenticated owner.

Dashboard totals and category counts come from `GET /api/tasks/stats`, which calls `getTaskStats(ownerId, timezone)` and performs the aggregation in PostgreSQL. The calendar calls `GET /api/tasks/calendar` with a maximum 42-day date range; `getCalendarTasks(ownerId, startDate, endDate)` returns only dated tasks belonging to that owner. Tasks without due dates remain in the task list and totals but do not appear on the calendar. Recurring tasks are not supported by the current task model.

## Assistant request

1. The dashboard sends only the new user message to `POST /api/agent`; the server retrieves recent completed conversation history from PostgreSQL.
2. `app/api/agent/route.ts` checks the session, validates the request body, and applies a 10-requests-per-minute per-user limit using an atomic PostgreSQL upsert.
3. `lib/agent.ts` sends the conversation and tools through `lib/agent-provider.mjs`, which tries Groq first.
4. If the selected provider returns a tool call, `lib/tools.ts` validates its arguments and dispatches to task modules.
5. Task modules use the repository and PostgreSQL. The agent sends tool results back through the provider that completed the request, then returns the final message. If Groq fails with a connection error or HTTP 408, 429, or 5xx response, the provider layer retries through OpenRouter. Other errors are rethrown without fallback.

Delete requests first create a confirmation token. The route only deletes after the browser submits that token; the database operation checks expiry and ownership in a transaction.

## Email verification and password reset

On sign-up, `AuthPanel` calls Better Auth's email registration endpoint. Better Auth stores the user with `emailVerified = false` and sends a one-hour verification link using the Resend callback in `lib/auth.ts`. Sign-in requires a verified email; an unverified sign-in attempt sends another verification link. After verification, Better Auth can create a session.

For password reset, `AuthPanel` calls Better Auth's `requestPasswordReset` endpoint. Better Auth looks up the email and creates a one-hour token in the `verification` table. The Resend callback sends the link. It returns to `/reset-password`, whose form calls Better Auth's `resetPassword` endpoint with the token and new password.

The reset request intentionally returns a generic success message. A server log saying `Reset Password: User not found` means the submitted email does not exactly match a `"user".email` value in the active database.

## Database and local configuration

- `lib/db.ts` creates one shared `pg.Pool` from `DATABASE_URL`.
- `tasks_owner_id_page_idx` supports owner-filtered task page retrieval.
- The task-list, stats, and calendar repository operations always filter by the authenticated owner ID.
- `agent_request_limits` stores per-user assistant request windows; requests beyond 10 per minute receive HTTP 429 with `Retry-After`.
- Agent turns use PostgreSQL leases renewed during model calls. Transactions that need both conversation and turn locks acquire them in that order. Lease renewal rejects expired tokens; the next request recovers an expired turn as failed and increments its fencing epoch rather than assigning a new worker to it. Task mutations and their tool-call receipts commit in one fenced transaction, allowing the interrupted turn to report known partial completion without replaying a mutation.
- Before applying `011_agent_turn_leases.sql`, stop and drain older application workers. Existing in-progress turns are marked interrupted with a warning that changes may already have been saved.
- `getTaskById(ownerId, taskId)` filters by both task ID and owner ID; delete confirmation uses this query instead of loading every task first.
- `lib/auth.ts` configures Better Auth with that pool, email/password login, database sessions, and the Resend reset callback. Each user has a validated IANA `timezone` field that is returned in the authenticated session; new registrations use the browser timezone or default to `Africa/Casablanca`.
- `lib/application-timezone.mjs` calculates local calendar dates and day offsets from each authenticated user's timezone. The assistant, due-today aggregation, and time-only task scheduling all use that same user timezone.
- `db/migrations/` defines task and Better Auth tables.
- Docker Compose is the only local development database setup; a host-installed PostgreSQL server is not required. It runs `postgres:15-alpine`, maps host port `5433` to container port `5432`, and stores data in `todo_agent_postgres15_data`.
- Start the local database with `docker compose up -d postgres`; verify it with `docker compose exec postgres pg_isready -U myuser -d mydatabase`.
- `.env` configures the Compose database. `.env.local` configures the Next.js app and connects to the Docker-published host port `127.0.0.1:5433`. The user, password, and database in `DATABASE_URL` must match the PostgreSQL container settings.
- Production may use a hosted PostgreSQL provider by setting `DATABASE_URL` to its connection string and configuring its required SSL options.

## Troubleshooting by log

| Log or status | Where it fails | What to inspect |
| --- | --- | --- |
| `ECONNREFUSED` from the local app database connection | The Docker PostgreSQL container is stopped or not yet accepting connections | Run `docker compose up -d postgres`, then `docker compose exec postgres pg_isready -U myuser -d mydatabase`; confirm local `DATABASE_URL` uses port `5433` |
| `28P01` / `password authentication failed for user "myuser"` | PostgreSQL connection, before Better Auth can check a Todo Agent account | `DATABASE_URL`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, and the running database role password |
| `GET /api/auth/get-session 500` with a PostgreSQL error | Better Auth session lookup cannot reach PostgreSQL | Same database connection settings; a 500 here is not a user password failure |
| `401` from `/api/tasks` or `/api/agent` | No valid Better Auth session cookie | Sign in and check `/api/auth/get-session` |
| `POST /api/auth/request-password-reset 200` plus `Reset Password: User not found` | Reset endpoint worked, but email lookup found no matching user | Compare the exact submitted email with `SELECT email FROM "user";` |
| `POST /api/agent` provider failure | Both the primary and fallback provider may have failed | Check `GROQ_API_KEY`, `GROQ_MODEL`, `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, network access, and provider availability |

## Main files

- `app/auth-panel.tsx`: sign-in, sign-up, and reset-link request UI.
- `app/reset-password/page.tsx` and `reset-password-form.tsx`: reset-link landing page and new-password form.
- `app/api/auth/[...all]/route.ts`: Better Auth HTTP handler.
- `app/api/tasks/route.ts`: authenticated paginated task-list API.
- `app/api/tasks/stats/route.ts` and `app/api/tasks/calendar/route.ts`: owner-scoped aggregations and date-range task retrieval.
- `app/api/agent/route.ts`: authenticated assistant API and delete confirmation endpoint.
- `lib/auth.ts`, `lib/auth-client.ts`, and `lib/session.ts`: auth setup, browser client, and server session lookup.
- `lib/agent.ts`, `lib/agent-provider.mjs`, `lib/agent-turn-lease.ts`, `lib/llm.ts`, and `lib/tools.ts`: provider orchestration and fallback, turn ownership, LLM clients, and task tool dispatch.
- `lib/db.ts` and `lib/tasks/repository.ts`: PostgreSQL pool and task queries.
- `db/migrations/005_add_owner_id_page_index.sql` and `006_agent_request_limits.sql`: task-page index and shared assistant rate-limit storage.
- `db/migrations/008_require_task_owner.sql`: refuses unowned tasks and enforces non-null task ownership without guessing their account.
- `db/migrations/011_agent_turn_leases.sql`: adds turn leases and durable tool-effect receipts for safe stale-turn recovery.
