# todo-agent

A productivity dashboard for managing tasks with calendar views, search, and CSV export. Built with Next.js, PostgreSQL, and a Groq-powered assistant for task management.
Tasks can be added, edited, listed, and sorted in chat, with optional due dates and scheduled times. A time without a date is scheduled for today. Deletion requires a confirmation and the confirmation expires after five minutes.

## Set up PostgreSQL

For the supplied local Compose setup, copy `.env.example` to `.env` and `.env.local.example` to `.env.local`. Use the same local password in both files, then set your Groq key in `.env.local`.

The Compose service reads its PostgreSQL settings from `.env`. It uses the local `postgres:15-alpine` image on host port `5433`:

```env
POSTGRES_USER=myuser
POSTGRES_PASSWORD=your-local-password
POSTGRES_DB=mydatabase
```

The app uses `DATABASE_URL` from `.env.local` (the local Compose URL uses `127.0.0.1:5433`). For a hosted PostgreSQL database, replace it with the provider's connection string and use the SSL option required by that provider. Keep `.env` and `.env.local` private; only the example files belong in Git.

Authentication uses Better Auth and the same PostgreSQL database. Set `BETTER_AUTH_URL` to the app origin and `BETTER_AUTH_SECRET` to a random secret with at least 32 characters in `.env.local`. Use an HTTPS origin for production. The app supports email/password registration and sign-in; passwords must be at least 12 characters. Better Auth stores password hashes, users, and sessions in PostgreSQL.

Create the tables and indexes:

```bash
npm run db:migrate
```

This applies the task, Better Auth, task ownership, and scheduled-time migrations. Existing tasks are left unassigned so the first account cannot automatically claim data. After creating the account that owns the old tasks, assign them once with:

```bash
npm run db:assign-legacy -- your-email@example.com
```

Password reset is available from the sign-in screen. It sends a one-hour reset link through Resend. Set `RESEND_API_KEY` and `RESET_EMAIL_FROM` in `.env.local`; Resend requires the sender domain to be verified. After changing these values, restart the app. Email verification is not enabled. Rate limiting is enabled with Better Auth's in-process storage, which fits a single app instance; multiple instances will need shared rate-limit storage.

## Import existing tasks

Download the current task sheet as a CSV (the dashboard CSV export also works once connected), then import that file after running the migration:

```bash
npm run db:import -- ./tasks.csv
```

The import accepts `Task,Priority,Due,Status,Category,Notes`, optionally followed by `Created At,Updated At,Completed At`. It inserts rows in one transaction; running it again inserts duplicates.

When the original sheet credentials remain in `.env.local`, the one-time importer can copy rows directly from the `To-Do` tab. It stops if the PostgreSQL `tasks` table already has rows:

```bash
npm run db:import-sheet
```

## Run locally

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The app includes the daily, weekly, and monthly task calendar, searchable and category-filtered task list, CSV export, task counts, daily plan suggestions, and confirmation-gated deletion. The water tracker stays in browser `localStorage`.

## Backend reading order

Start at the route handler and follow the call chain:

1. `app/api/agent/route.ts` validates chat requests and handles delete confirmation clicks. It requires a Better Auth session.
2. `lib/agent.ts` runs the Groq conversation and dispatches model tool calls.
3. `lib/tools.ts` defines the assistant tools and validates each tool's input.
4. `lib/tasks/model.ts`, `repository.ts`, and `delete-confirmations.ts` define task data, PostgreSQL queries, and the confirmation transaction.
5. `lib/db.ts` owns the shared PostgreSQL connection pool.
6. `lib/auth.ts` configures Better Auth with PostgreSQL, email/password accounts, and database sessions. `lib/session.ts` resolves the current user for protected routes.

The browser task list starts at `app/api/tasks/route.ts` and reads through the same repository.

## Project structure

```text
app/api/auth/[...all]/route.ts Better Auth endpoints
app/api/tasks/route.ts       Authenticated task list endpoint
app/api/agent/route.ts       AI task commands and delete confirmation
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
scripts/migrate.mjs          Applies the SQL migrations
scripts/assign-legacy-tasks.mjs  Assigns pre-auth tasks to their owner
scripts/import-csv.mjs       Imports dashboard CSV exports
```
