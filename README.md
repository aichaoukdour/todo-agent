# todo-agent

A productivity dashboard for managing tasks with calendar views, search, and CSV export. Built with Next.js, PostgreSQL, and a Groq-powered assistant for task management.
Tasks can be added, edited, listed, and sorted in chat. Deletion requires a confirmation and the confirmation expires after five minutes.

## Set up PostgreSQL

For the supplied local Compose setup, copy `.env.example` to `.env` and `.env.local.example` to `.env.local`. Use the same local password in both files, then set your Groq key in `.env.local`.

The Compose service reads its PostgreSQL settings from `.env`:

```env
POSTGRES_USER=myuser
POSTGRES_PASSWORD=your-local-password
POSTGRES_DB=mydatabase
```

The app uses `DATABASE_URL` from `.env.local`. For a hosted PostgreSQL database, replace it with the provider's connection string and use the SSL option required by that provider. Keep `.env` and `.env.local` private; only the example files belong in Git.

Create the tables and indexes:

```bash
npm run db:migrate
```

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

1. `app/api/agent/route.ts` validates chat requests and handles delete confirmation clicks.
2. `lib/agent.ts` runs the Groq conversation and dispatches model tool calls.
3. `lib/tools.ts` defines the assistant tools and validates each tool's input.
4. `lib/tasks/model.ts`, `repository.ts`, and `delete-confirmations.ts` define task data, PostgreSQL queries, and the confirmation transaction.
5. `lib/db.ts` owns the shared PostgreSQL connection pool.

The browser task list starts at `app/api/tasks/route.ts` and reads through the same repository.

## Project structure

```text
app/api/tasks/route.ts       Task list endpoint
app/api/agent/route.ts       AI task commands and delete confirmation
lib/db.ts                    PostgreSQL connection pool
lib/tasks/model.ts           Task types and input validation
lib/tasks/repository.ts      Task SQL queries
lib/tasks/delete-confirmations.ts  Transactional delete confirmation
lib/tasks/index.ts           Task module exports
lib/tools.ts                 Assistant task tools
db/migrations/               SQL schema migrations
scripts/migrate.mjs          Applies the initial schema
scripts/import-csv.mjs       Imports dashboard CSV exports
```
