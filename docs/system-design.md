# Todo Agent: Current System Design

## Overview

Todo Agent is a modular monolith built with Next.js App Router. The browser UI and HTTP API are part of one application and can be deployed together. PostgreSQL is the system of record for tasks and delete confirmations. Groq powers the natural-language task assistant.

The code is organized into layers inside the application rather than separate network services. This keeps task rules and database access distinct while leaving deployment and operations straightforward.

## Components

```text
Browser
  ├─ Dashboard and task list
  ├─ Water tracker (browser localStorage)
  └─ HTTP requests
       ├─ GET  /api/tasks
       └─ POST /api/agent
               ├─ Groq chat completion
               ├─ Validated task tools
               └─ Task modules
                    ├─ Task model and validation
                    ├─ PostgreSQL repository
                    └─ Delete confirmation transaction
                         └─ PostgreSQL
```

### Presentation and HTTP API

- `app/page.tsx` is the client-side dashboard. It loads tasks, displays calendar and list views, and sends assistant commands.
- `app/api/tasks/route.ts` returns the current task list.
- `app/api/agent/route.ts` validates assistant requests, runs the agent, and accepts delete confirmation tokens.

### Assistant

- `lib/agent.ts` builds the Groq conversation and runs the tool-call loop.
- `lib/tools.ts` describes the available assistant tools, validates tool arguments, and dispatches operations to task modules.
- The assistant can list, add, update, and sort tasks. A delete request only creates a confirmation; deletion happens after the user confirms it.

### Task and persistence layers

- `lib/tasks/model.ts` defines task types, allowed values, and input schemas.
- `lib/tasks/repository.ts` contains parameterized SQL for listing, creating, updating, and sorting tasks.
- `lib/tasks/delete-confirmations.ts` persists confirmation tokens and performs the confirmed delete in a database transaction.
- `lib/tasks/index.ts` is the public entry point for task modules.
- `lib/db.ts` creates and reuses the PostgreSQL connection pool.

## Data model

The initial schema is in `db/migrations/001_create_tasks.sql`.

- `tasks` stores a task title, priority, optional due date, status, category (`tag`), notes, and created/updated/completed timestamps.
- `task_delete_confirmations` stores a UUID token, task ID, expected title, and expiration time. The task ID references `tasks` and is removed with its task.
- Priorities and statuses are constrained in PostgreSQL as well as validated at the application boundary.
- `DATABASE_POOL_SIZE` configures the per-process PostgreSQL pool; it defaults to 10.

Water intake is separate from task storage and remains in the browser's `localStorage`.

## Main request flows

### Load tasks

1. The dashboard requests `GET /api/tasks`.
2. The route calls the task repository.
3. The repository queries PostgreSQL and maps database rows to the task shape returned to the UI.

### Run an assistant command

1. The browser posts the recent chat messages to `POST /api/agent`.
2. The route validates the request body.
3. The agent sends the conversation and tool definitions to Groq.
4. When Groq selects a task tool, `lib/tools.ts` validates its arguments and calls the task module.
5. The repository performs the database operation; the agent returns a short response to the browser.

### Confirm a delete

1. The assistant creates a five-minute confirmation token stored in PostgreSQL.
2. The browser shows a confirmation control.
3. On confirmation, the API looks up and locks the token in a transaction, checks its expiry and expected task title, deletes the matching task, removes the token, and commits.

## Local operation and migration

`compose.yaml` defines a PostgreSQL 17 container for local development. `.env.local` contains the app's `DATABASE_URL`. `npm run db:migrate` applies the initial schema. `npm run db:import-sheet` copies tasks directly from the configured Google Sheet into an empty database. `npm run db:import -- ./tasks.csv` imports a CSV exported from the sheet or dashboard.

The local PostgreSQL 17 container is running, the initial schema is applied, and three tasks have been imported from the configured Google Sheet. The task API returned HTTP 200 after the import.

## Current scope and boundaries

- The app is one deployable Next.js application; PostgreSQL and Groq are external dependencies.
- The task API currently has no sign-in or per-user ownership checks. It should be treated as a private app until authentication and task ownership are added.
- CSV import inserts rows and is intended for a one-time migration; repeating it creates duplicate tasks.
- Database connection capacity should be reviewed before deploying many serverless instances. A provider's pooler may be needed.
- There is no separate background worker. Assistant requests run in the API request flow.
