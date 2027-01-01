# todo-agent

A productivity dashboard for managing tasks with calendar views, search, and CSV export. Built with Next.js, PostgreSQL, and an AI assistant powered by Groq with OpenRouter fallback for task management.
Tasks can be added, edited, listed, and sorted in chat, with optional due dates and scheduled times. A time without a date is scheduled for today. Deletion requires a confirmation and the confirmation expires after five minutes.

Conversations are stored per account in PostgreSQL, including assistant responses and tool interactions. The browser sends only the new user message; the server replays the six most recent completed turns, so follow-ups such as “Tomorrow” retain their context without trusting client-supplied assistant messages. Older turns remain stored in the transcript. Only one turn may be active per conversation; distinct requests sent while a turn is unfinished are rejected with `409`. An unfinished turn left by a server crash continues to block the conversation; check whether its task changes took effect before starting a new conversation. If a later model request fails after task changes succeeded, the transcript reports those saved changes. Message requests carry a stable request ID, so retrying an unresolved request will not execute its tools a second time.

## Run the local database with Docker

Docker Compose is the only supported local development database setup; you do not need to install PostgreSQL on the host. Copy `.env.example` to `.env` and `.env.local.example` to `.env.local`. Use the same database password in both files, then configure `GROQ_API_KEY`, `GROQ_MODEL`, `OPENROUTER_API_KEY`, and `OPENROUTER_MODEL` in `.env.local`. Groq is primary; OpenRouter is the fallback.

The Compose service reads its PostgreSQL settings from `.env`. It runs the `postgres:15-alpine` container and publishes container port `5432` as host port `5433`. The app connects to `127.0.0.1:5433`; do not point the local app at a host-installed PostgreSQL server on port `5432`.

```env
POSTGRES_USER=myuser
POSTGRES_PASSWORD=your-local-password
POSTGRES_DB=mydatabase
```

Start Docker PostgreSQL before running migrations or the app:

```bash
docker compose up -d postgres
docker compose exec postgres pg_isready -U myuser -d mydatabase
npm run db:migrate
```

This applies the task, Better Auth, task ownership, scheduled-time, assistant rate-limit, persistent conversation, request-idempotency, and agent-turn lease migrations. Before applying migration `011_agent_turn_leases.sql` in a deployment, stop and drain all older application workers; the migration marks their unfinished turns interrupted and warns that task changes may already have been saved. Do not replay those requests. Migration `008_require_task_owner.sql` refuses to enforce `NOT NULL` while any task is unowned; it never guesses which account owns existing data. If this happens, create and verify the correct account, inspect the unowned tasks, and use the bulk assignment command only if every unowned task belongs to that same account:

```bash
npm run db:assign-legacy -- your-email@example.com --confirm-all-unowned
```

The command requires a verified account and explicit confirmation because it assigns every currently unowned task to that account. Inspect the rows before running it:

```sql
SELECT id, title, created_at
FROM tasks
WHERE owner_id IS NULL
ORDER BY id;
```

If unowned tasks have different owners or you cannot verify their owner, do not run the bulk command; prepare an explicit per-task ownership mapping instead. Rerun `npm run db:migrate` after ownership is resolved.

Migration runs are serialized with a PostgreSQL advisory lock and each migration is transactional. The runner records successful migrations and SHA-256 checksums in `schema_migrations`, and refuses to run if an applied SQL file has changed; create a new migration instead of editing applied SQL. On databases that predate this tracking, it verifies a migration's expected schema before recording it as a baseline. For recorded history, it validates the latest schema snapshot rather than obsolete intermediate snapshots, while checking every available SQL checksum.

Each account stores an IANA timezone. New accounts use the browser's timezone when available; otherwise the default is `Africa/Casablanca`. Update it in the account profile. The assistant's relative-date interpretation, due-today statistics, and date fallback for time-only tasks use that user's timezone.

The weather card requests device location automatically when it loads; the browser may ask for permission. It displays current conditions without an hourly forecast. Coordinates go to Open-Meteo for the weather and are rounded to two decimal places before the authenticated server requests a city and country from OpenStreetMap Nominatim. Lookup results are cached for 24 hours and uncached requests are spaced by at least one second per server process. The card links to both data providers for attribution. To use a Nominatim-compatible reverse-geocoding endpoint instead, set `WEATHER_GEOCODER_REVERSE_URL` in `.env.local`.

If you changed `POSTGRES_USER` or `POSTGRES_DB`, use those values in the readiness command. The app uses `DATABASE_URL` from `.env.local`. For production deployments, configure `DATABASE_URL` with the hosted PostgreSQL provider's connection string and required SSL options. Keep `.env` and `.env.local` private; only the example files belong in Git.

Authentication uses Better Auth and the same PostgreSQL database. Set `BETTER_AUTH_URL` to the app origin and `BETTER_AUTH_SECRET` to a random secret with at least 32 characters in `.env.local`. Use an HTTPS origin for production. The app supports email/password registration and sign-in; passwords must be at least 12 characters. New accounts must verify their email before signing in. Better Auth stores password hashes, users, timezones, and sessions in PostgreSQL.

Email verification and password reset use Resend. Set `RESEND_API_KEY` and `RESET_EMAIL_FROM` in `.env.local`; Resend requires the sender domain to be verified. Verification and reset links expire after one hour. Password reset is available from the sign-in screen. After changing email settings, restart the app. The assistant allows 10 requests per account per minute using PostgreSQL-backed rate-limit state. Groq is the primary LLM provider; OpenRouter is used as a fallback for connection errors and HTTP 408, 429, or 5xx responses. Other Groq errors are returned without fallback. Configure both providers in `.env.local`. Groq provider rate limits also return HTTP 429: daily quota exhaustion is reported separately from temporary throttling, and a valid numeric `Retry-After` value is forwarded when Groq provides one. Agent failure logs record the turn ID, provider status, and safe error classification without logging request content or provider error details. Better Auth rate limiting uses in-process storage, which fits a single app instance; multiple instances need shared Better Auth rate-limit storage.

### Simulate Groq failures in development

Set `GROQ_DEV_SIMULATION` in `.env.local` and restart `npm run dev`:

| Value | Simulated result |
| --- | --- |
| `off` | Normal Groq requests (default) |
| `daily_quota` | HTTP 429, daily quota exhausted |
| `temporary_rate_limit` | HTTP 429, temporary throttling and `Retry-After: 30` |
| `provider_error` | Unexpected provider error, returned as HTTP 500 |

The simulation is honored only when `NODE_ENV` is exactly `development`; it is ignored in production. It throws a Groq SDK error after authentication, application rate limiting, request validation, and turn creation, but before constructing or calling the Groq client. No provider request is sent. The normal request ID, turn persistence, and failed-turn handling remain in effect. Use a dedicated conversation: each simulated request writes a failed turn to the local PostgreSQL database. Set the value back to `off` and restart the dev server to disable simulations.

To inspect a simulated turn, query by the conversation ID and request ID shown in the browser request payload:

```sql
SELECT turn.id::text AS turn_id, turn.request_id::text AS request_id,
       turn.status, message.role, message.content, message.created_at
FROM agent_conversation_turns AS turn
JOIN agent_conversations AS conversation
  ON conversation.id = turn.conversation_id
JOIN agent_conversation_messages AS message
  ON message.turn_id = turn.id
WHERE conversation.id = '<conversation-id>'
  AND turn.request_id = '<request-id>'
ORDER BY message.id;
```

## Import existing tasks

Download the current task sheet as a CSV (the dashboard CSV export also works once connected), then import that file after running the migration:

```bash
npm run db:import -- ./tasks.csv --owner-email your-email@example.com
```

The import requires the email of an existing verified account and assigns every imported task to that account. The importer accepts the dashboard export format `Task,Priority,Due,Time,Status,Category,Notes`, as well as the legacy `Task,Priority,Due,Status,Category,Notes` format optionally followed by `Created At,Updated At,Completed At`. Scheduled times are preserved when present and require a due date. Imports run in one transaction; running one again inserts duplicates.

When the original sheet credentials remain in `.env.local`, the one-time importer can copy rows directly from the `To-Do` tab. It stops if the PostgreSQL `tasks` table already has rows:

```bash
npm run db:import-sheet -- --owner-email your-email@example.com
```

## Run locally

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The app includes the daily, weekly, and monthly task calendar, searchable and category-filtered task list, CSV export, task counts, daily plan suggestions, and confirmation-gated deletion. The water tracker stays in browser `localStorage`.

## Backend reading order

Start at the route handler and follow the call chain:

1. `app/api/agent/route.ts` validates chat actions, authenticates requests, loads server-owned history, and handles delete confirmations.
2. `lib/agent-conversations.ts` owns conversation persistence, recent-history retrieval, and transcript loading.
3. `lib/agent.ts` coordinates Groq requests, OpenRouter fallback, and model tool calls.
4. `lib/tools.ts` defines the assistant tools and validates each tool's input.
5. `lib/tasks/model.ts`, `repository.ts`, and `delete-confirmations.ts` define task data, PostgreSQL queries, and the confirmation transaction.
6. `lib/db.ts` owns the shared PostgreSQL connection pool.
6. `lib/auth.ts` configures Better Auth with PostgreSQL, email/password accounts, and database sessions. `lib/session.ts` resolves the current user for protected routes.

The browser task list starts at `app/api/tasks/route.ts` and reads through the same repository. It pages results (`limit` and `cursor`) with a maximum page size of 100; search and category filtering run in PostgreSQL. Dashboard totals and categories come from `/api/tasks/stats`, while `/api/tasks/calendar` returns only the requested 42-day date range. All three operations enforce ownership using the authenticated session. Tasks without due dates remain in the task list and totals but do not appear on the calendar. Recurring tasks are not currently supported.

## Project structure

```text
app/api/auth/[...all]/route.ts Better Auth endpoints
app/api/tasks/route.ts       Authenticated task list endpoint
app/api/agent/route.ts       AI task commands and delete confirmation
app/api/agent/conversations/ Account-owned conversation endpoints
app/auth-panel.tsx           Email/password sign-in and registration
lib/auth.ts                  Better Auth server configuration
lib/session.ts               Server-side session lookup
lib/db.ts                    PostgreSQL connection pool
lib/tasks/model.ts           Task types and input validation
lib/tasks/repository.ts      Task SQL queries
lib/tasks/delete-confirmations.ts  Transactional delete confirmation
lib/tasks/index.ts           Task module exports
lib/tools.ts                 Assistant task tools
db/migrations/               SQL schema migrations
db/migrations/008_require_task_owner.sql  Refuses unowned tasks and enforces task ownership
db/migrations/009_agent_conversations.sql Persistent assistant conversation schema
db/migrations/010_agent_turn_idempotency.sql Prevents replaying an existing agent request
db/migrations/011_agent_turn_leases.sql Recovers stale turns without replaying tools
db/migrations/012_delete_confirmation_task_version.sql  Prevents deleting tasks changed after confirmation
scripts/migrate.mjs          Applies the SQL migrations
scripts/assign-legacy-tasks.mjs  Assigns verified legacy task ownership explicitly
scripts/import-csv.mjs       Imports dashboard CSV exports for a verified owner
scripts/import-google-sheet.mjs  Imports Google Sheets tasks for a verified owner
```
