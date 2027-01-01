import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type Database from 'better-sqlite3';

function resolveSchemaPath(): string {
  const candidates: string[] = [];

  try {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    candidates.push(path.join(currentDir, 'schema.sql'));
  } catch {
    // Fallback below when import.meta.url is not a file URL in bundled environments.
  }

  candidates.push(path.join(process.cwd(), 'src', 'db', 'schema.sql'));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Unable to locate schema.sql. Checked: ${candidates.join(', ')}`,
  );
}

/**
 * Runs idempotent DDL migrations from schema.sql against the provided database.
 */
export function runMigrations(db: Database.Database): void {
  const schemaPath = resolveSchemaPath();
  const sql = fs.readFileSync(schemaPath, 'utf8');
  db.exec(sql);
}
