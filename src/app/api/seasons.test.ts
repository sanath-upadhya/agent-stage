import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDb } from '@/db/client';
import { GET as getCartridges } from './cartridges/route';
import { GET as getHealth } from './health/route';
import { GET as getReplay } from './seasons/[id]/replay/route';
import { GET as getSeason, PATCH as patchSeason } from './seasons/[id]/route';
import { POST as stepSeasonRoute } from './seasons/[id]/step/route';
import { GET as streamSeason } from './seasons/[id]/stream/route';
import { GET as listSeasonsRoute, POST as createSeasonRoute } from './seasons/route';

function makeJsonRequest(url: string, method: string, body?: unknown): Request {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function makeParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe('REST API & SSE Live Event Stream', () => {
  let tempDir: string;
  let originalDbPath: string | undefined;

  beforeEach(() => {
    originalDbPath = process.env.DATABASE_PATH;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-stage-api-'));
    process.env.DATABASE_PATH = path.join(tempDir, 'test.db');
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
    vi.restoreAllMocks();
  });

  it('pings SQLite on GET /api/health', async () => {
    const res = getHealth();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      status: 'ok',
      service: 'agent-stage',
      db: 'ok',
    });
  });

  it('lists available cartridges on GET /api/cartridges', async () => {
    const res = getCartridges();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      cartridges: Array<{ id: string; mode: string }>;
    };
    expect(body.cartridges.length).toBeGreaterThanOrEqual(1);
    expect(body.cartridges.some((c) => c.id === 'outwit-island')).toBe(true);
  });

  it('creates a season, steps through slots 1 -> 2 -> 3, advances round, and persists state', async () => {
    const createRes = await createSeasonRoute(
      makeJsonRequest('http://localhost/api/seasons', 'POST', {
        mode: 'A',
        cartridgeId: 'outwit-island',
        seed: 101,
        budgetUsd: 0.5,
        forceMock: true,
      }),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      season: {
        id: string;
        round: number;
        slot: number;
        status: string;
        budgetUsd: number;
        spentUsd: number;
      };
      agents: Array<{ id: string }>;
      notebooks: Record<string, { tokenEstimate: number }>;
      trustEdges: Array<{ fromAgentId: string; toAgentId: string; score: number }>;
      cards: Array<{ id: string }>;
      events: Array<{ seq: number; zone: string }>;
      usageSummary: { calls: number };
      routerStatus: { providers: Array<{ provider: string }> };
    };

    const seasonId = created.season.id;
    expect(created.season.round).toBe(1);
    expect(created.season.slot).toBe(1);
    expect(created.season.status).toBe('running');
    expect(created.season.budgetUsd).toBe(0.5);
    expect(created.agents.length).toBeGreaterThan(0);
    expect(Object.keys(created.notebooks).length).toBe(created.agents.length);
    expect(created.trustEdges.length).toBeGreaterThan(0);
    expect(created.routerStatus.providers.length).toBeGreaterThan(0);

    // List seasons includes newly created season
    const listRes = listSeasonsRoute();
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      seasons: Array<{ id: string; round: number; slot: number }>;
    };
    expect(listBody.seasons.some((s) => s.id === seasonId)).toBe(true);

    // Slot 1 -> 2
    const step1Res = await stepSeasonRoute(
      makeJsonRequest(`http://localhost/api/seasons/${seasonId}/step`, 'POST', {
        forceMock: true,
      }),
      makeParams(seasonId),
    );
    expect(step1Res.status).toBe(200);
    const step1 = (await step1Res.json()) as {
      snapshot: {
        season: { round: number; slot: number };
        immuneAgentId: string | null;
      };
      newEvents: Array<{ seq: number }>;
    };
    expect(step1.snapshot.season.round).toBe(1);
    expect(step1.snapshot.season.slot).toBe(2);
    expect(step1.snapshot.immuneAgentId).toBeTruthy();
    expect(step1.newEvents.length).toBeGreaterThan(0);

    // Slot 2 -> 3
    const step2Res = await stepSeasonRoute(
      makeJsonRequest(`http://localhost/api/seasons/${seasonId}/step`, 'POST', {
        forceMock: true,
      }),
      makeParams(seasonId),
    );
    expect(step2Res.status).toBe(200);
    const step2 = (await step2Res.json()) as {
      snapshot: { season: { round: number; slot: number } };
    };
    expect(step2.snapshot.season.round).toBe(1);
    expect(step2.snapshot.season.slot).toBe(3);

    // Slot 3 -> Round 2, Slot 1
    const step3Res = await stepSeasonRoute(
      makeJsonRequest(`http://localhost/api/seasons/${seasonId}/step`, 'POST', {
        forceMock: true,
      }),
      makeParams(seasonId),
    );
    expect(step3Res.status).toBe(200);
    const step3 = (await step3Res.json()) as {
      snapshot: { season: { round: number; slot: number } };
    };
    expect(step3.snapshot.season.round).toBe(2);
    expect(step3.snapshot.season.slot).toBe(1);

    // Verify full snapshot persistence
    const getRes = await getSeason(
      new Request(`http://localhost/api/seasons/${seasonId}`),
      makeParams(seasonId),
    );
    expect(getRes.status).toBe(200);
    const snapshot = (await getRes.json()) as {
      season: { round: number; slot: number };
      events: Array<{ seq: number; zone: string }>;
      notebooks: Record<string, { tokenEstimate: number; updatedRound: number }>;
      trustEdges: Array<{ score: number }>;
      usageSummary: { calls: number; inputTokens: number; outputTokens: number };
    };
    expect(snapshot.season.round).toBe(2);
    expect(snapshot.season.slot).toBe(1);
    expect(snapshot.events.length).toBeGreaterThan(created.events.length);
    expect(snapshot.usageSummary.calls).toBeGreaterThanOrEqual(3);
    expect(snapshot.usageSummary.inputTokens).toBeGreaterThan(0);
    expect(snapshot.usageSummary.outputTokens).toBeGreaterThan(0);
    expect(
      Object.values(snapshot.notebooks).every((n) => n.updatedRound >= 1),
    ).toBe(true);
    expect(snapshot.trustEdges.length).toBeGreaterThan(0);

    // Replay filters by ?zone=secret accurately
    const secretReplayRes = await getReplay(
      new Request(
        `http://localhost/api/seasons/${seasonId}/replay?zone=secret&round=1`,
      ),
      makeParams(seasonId),
    );
    expect(secretReplayRes.status).toBe(200);
    const secretReplay = (await secretReplayRes.json()) as {
      events: Array<{ zone: string; round: number }>;
    };
    expect(secretReplay.events.length).toBeGreaterThan(0);
    expect(
      secretReplay.events.every((ev) => ev.zone === 'secret' && ev.round === 1),
    ).toBe(true);
  });

  it('supports multiple independent seasons from the same cartridge without PK collisions', async () => {
    const res1 = await createSeasonRoute(
      makeJsonRequest('http://localhost/api/seasons', 'POST', {
        cartridgeId: 'outwit-island',
        seed: 1,
      }),
    );
    const res2 = await createSeasonRoute(
      makeJsonRequest('http://localhost/api/seasons', 'POST', {
        cartridgeId: 'outwit-island',
        seed: 2,
      }),
    );
    expect(res1.status).toBe(201);
    expect(res2.status).toBe(201);
    const s1 = (await res1.json()) as { season: { id: string } };
    const s2 = (await res2.json()) as { season: { id: string } };
    expect(s1.season.id).not.toBe(s2.season.id);
  });

  it('updates budgetUsd on PATCH and rejects invalid values with 400', async () => {
    const createRes = await createSeasonRoute(
      makeJsonRequest('http://localhost/api/seasons', 'POST', {
        seed: 7,
        budgetUsd: 0.4,
      }),
    );
    const { season } = (await createRes.json()) as {
      season: { id: string };
    };

    const okPatch = await patchSeason(
      makeJsonRequest(`http://localhost/api/seasons/${season.id}`, 'PATCH', {
        budgetUsd: 1.25,
        status: 'paused',
      }),
      makeParams(season.id),
    );
    expect(okPatch.status).toBe(200);
    const patchedBody = (await okPatch.json()) as {
      season: { budgetUsd: number; status: string };
    };
    expect(patchedBody.season.budgetUsd).toBe(1.25);
    expect(patchedBody.season.status).toBe('paused');

    const badPatch = await patchSeason(
      makeJsonRequest(`http://localhost/api/seasons/${season.id}`, 'PATCH', {
        budgetUsd: -5,
      }),
      makeParams(season.id),
    );
    expect(badPatch.status).toBe(400);
    const errBody = (await badPatch.json()) as {
      error: { code: string; message: string };
    };
    expect(errBody.error.code).toBe('validation_error');
  });

  it('returns 404 for unknown season IDs across endpoints', async () => {
    const missingId = 's_does_not_exist';

    expect(
      (
        await getSeason(
          new Request(`http://localhost/api/seasons/${missingId}`),
          makeParams(missingId),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await patchSeason(
          makeJsonRequest(
            `http://localhost/api/seasons/${missingId}`,
            'PATCH',
            { budgetUsd: 1 },
          ),
          makeParams(missingId),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await stepSeasonRoute(
          makeJsonRequest(
            `http://localhost/api/seasons/${missingId}/step`,
            'POST',
            { forceMock: true },
          ),
          makeParams(missingId),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await getReplay(
          new Request(`http://localhost/api/seasons/${missingId}/replay`),
          makeParams(missingId),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await streamSeason(
          new Request(`http://localhost/api/seasons/${missingId}/stream`),
          makeParams(missingId),
        )
      ).status,
    ).toBe(404);
  });

  it('enforces single-flight lock returning 409 Conflict on overlapping step calls', async () => {
    const createRes = await createSeasonRoute(
      makeJsonRequest('http://localhost/api/seasons', 'POST', {
        seed: 55,
      }),
    );
    const { season } = (await createRes.json()) as {
      season: { id: string };
    };

    const g = globalThis as typeof globalThis & {
      __agentStageActiveSteps?: Set<string>;
    };
    g.__agentStageActiveSteps = g.__agentStageActiveSteps ?? new Set<string>();
    g.__agentStageActiveSteps.add(season.id);

    try {
      const conflictRes = await stepSeasonRoute(
        makeJsonRequest(
          `http://localhost/api/seasons/${season.id}/step`,
          'POST',
          { forceMock: true },
        ),
        makeParams(season.id),
      );
      expect(conflictRes.status).toBe(409);
      const body = (await conflictRes.json()) as {
        error: { code: string };
      };
      expect(body.error.code).toBe('conflict');
    } finally {
      g.__agentStageActiveSteps.delete(season.id);
    }

    // Lock released: subsequent step succeeds
    const okRes = await stepSeasonRoute(
      makeJsonRequest(
        `http://localhost/api/seasons/${season.id}/step`,
        'POST',
        { forceMock: true },
      ),
      makeParams(season.id),
    );
    expect(okRes.status).toBe(200);
  });

  it('streams initial snapshot over SSE on GET /api/seasons/:id/stream and cleans up on abort', async () => {
    const createRes = await createSeasonRoute(
      makeJsonRequest('http://localhost/api/seasons', 'POST', {
        seed: 99,
      }),
    );
    const { season } = (await createRes.json()) as {
      season: { id: string };
    };

    const controller = new AbortController();
    const res = await streamSeason(
      new Request(`http://localhost/api/seasons/${season.id}/stream`, {
        signal: controller.signal,
      }),
      makeParams(season.id),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/event-stream');
    expect(res.headers.get('Cache-Control')).toContain('no-cache');

    const reader = res.body?.getReader();
    expect(reader).toBeDefined();
    const firstChunk = await reader!.read();
    expect(firstChunk.done).toBe(false);

    const text = new TextDecoder().decode(firstChunk.value);
    expect(text).toContain('event: snapshot');
    expect(text).toContain(season.id);

    controller.abort();
    await reader!.cancel();
  });
});
