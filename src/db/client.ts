import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { runMigrations } from './migrate';

const DEFAULT_DB_PATH = './data/agent-stage.db';

/**
 * Opens a SQLite database connection configured for WAL mode and strict foreign keys.
 * Creates parent directories automatically unless `dbPath` is `:memory:`.
 */
export function openDatabase(dbPath?: string): Database.Database {
  const targetPath = dbPath ?? process.env.DATABASE_PATH ?? DEFAULT_DB_PATH;

  if (targetPath !== ':memory:') {
    const dir = path.dirname(targetPath);
    if (dir && dir !== '.') {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new Database(targetPath);

  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');

  return db;
}

const globalForDb = globalThis as typeof globalThis & {
  __agentStageDb?: Database.Database;
};

/**
 * Returns the process-wide singleton SQLite database instance,
 * running idempotent schema migrations once on initial open.
 */
export function getDb(): Database.Database {
  if (!globalForDb.__agentStageDb) {
    const db = openDatabase(process.env.DATABASE_PATH ?? DEFAULT_DB_PATH);
    runMigrations(db);
    globalForDb.__agentStageDb = db;
  }

  return globalForDb.__agentStageDb;
}

/**
 * Closes the singleton database connection if one is open.
 */
export function closeDb(): void {
  if (globalForDb.__agentStageDb) {
    globalForDb.__agentStageDb.close();
    globalForDb.__agentStageDb = undefined;
  }
}
