# Microfinance Manager

An offline-capable loan and microfinance management application built with React, TypeScript, Express, and SQLite. Application records are stored locally in a SQLite database.

## Run locally

Requirements: Node.js 22.5 or newer (the server uses Node's built-in SQLite module).

In VS Code, open `main.py` and choose **Run Python File**. The launcher starts the existing Node.js app server in the project folder. You can also start it from a terminal with:

```sh
npm install
npm run dev
```

Run `npm install` once first if the project's dependencies have not been installed yet.

Open `http://localhost:3000`. The database is created automatically at `data/microfinance.db` on first run. Since this project is in OneDrive, the database and backup folder are synced there too. Set `DATABASE_PATH` to use another SQLite file path.

The default administrator account is `admin` / `admin123`; change its password after the first login.

For a production build, run `npm run build`, then start the server with `NODE_ENV=production npm start`.

## Data storage

SQLite stores records in separate tables for clients, loans, repayments, accounting, payroll, savings, and the other app collections. Record fields, including related record IDs, are stored in SQLite columns. The application loads this relational data at startup and saves changes after API requests using row-level upserts and deletes. Login sessions and temporary login-throttling state are held in memory and are cleared when the server restarts. Existing databases from the earlier snapshot format are migrated automatically on startup.

Daily backups are created in `data/backups` as `microfinance-YYYY-MM-DD.db`. A Windows scheduled task runs the backup at 2:00 AM local time when your account is signed in; if the computer is unavailable, it runs at the next opportunity. The backup script uses SQLite's online backup API, checks each file's integrity, and retains 90 days of dated backups. Run one manually with `python scripts/backup_database.py`.

The live database is stored in OneDrive as requested. Run the app against it from one computer at a time, and let OneDrive finish syncing before opening it from another device. SQLite's write-ahead log depends on reliable local file locking and should not be used as a shared live database across multiple computers; use backups for recovery and transfer instead.

Run the calculation tests with `npm test`, and the backup/retention test with `npm run test:backup`.

To start with a fresh database, stop the server and remove the configured SQLite file (and its `-wal` and `-shm` companion files, if present). This permanently deletes the data in that database.

## Project structure

```
server.ts              Express server and API startup
server/store.ts        SQLite persistence, shared data types, initial data
server/routes.ts       HTTP API routes
server/models/         Loan, accounting, payroll, savings, and other domain logic
src/                   React application and views
data/                  Local SQLite database (created automatically)
scripts/backup_database.py  Verified daily SQLite backup utility
```
