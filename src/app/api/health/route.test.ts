import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb } from '@/db/client';
import { GET } from './route';

describe('GET /api/health', () => {
  let tempDir: string;
  let originalDbPath: string | undefined;

  beforeEach(() => {
    originalDbPath = process.env.DATABASE_PATH;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-stage-health-'));
    process.env.DATABASE_PATH = path.join(tempDir, 'health.db');
    closeDb();
  });

  afterEach(() => {
    closeDb();
    if (originalDbPath === undefined) {
      delete process.env.DATABASE_PATH;
    } else {
      process.env.DATABASE_PATH = originalDbPath;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('returns HTTP 200 with service and db ok status', async () => {
    const response = GET();
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body).toEqual({ status: 'ok', service: 'agent-stage', db: 'ok' });
  });
});
