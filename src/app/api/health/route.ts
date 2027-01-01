import { NextResponse } from 'next/server';
import { getDb } from '@/db/client';

export function GET() {
  try {
    const db = getDb();
    db.prepare('SELECT 1 AS ok').get();
    return NextResponse.json(
      { status: 'ok', service: 'agent-stage', db: 'ok' },
      { status: 200 },
    );
  } catch {
    return NextResponse.json(
      { status: 'error', service: 'agent-stage', db: 'error' },
      { status: 503 },
    );
  }
}
