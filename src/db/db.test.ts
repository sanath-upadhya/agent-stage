import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from './client';
import { runMigrations } from './migrate';
import {
  createAgentsRepository,
  createCardsRepository,
  createEventsRepository,
  createNotebooksRepository,
  createSeasonsRepository,
  createTrustRepository,
  createUsageRepository,
} from './repositories';

describe('SQLite WAL layer & repositories', () => {
  let tempDir: string;
  let dbPath: string;
  let db: Database.Database;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-stage-db-test-'));
    dbPath = path.join(tempDir, 'nested', 'test.db');
    db = openDatabase(dbPath);
    runMigrations(db);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('configures WAL mode, busy_timeout, and foreign_keys on a temp file', () => {
    expect(fs.existsSync(dbPath)).toBe(true);

    const journalMode = db.pragma('journal_mode', { simple: true });
    const foreignKeys = db.pragma('foreign_keys', { simple: true });
    const busyTimeout = db.pragma('busy_timeout', { simple: true });

    expect(journalMode).toBe('wal');
    expect(foreignKeys).toBe(1);
    expect(busyTimeout).toBe(5000);
  });

  it('runs migrations idempotently without losing existing data', () => {
    const seasons = createSeasonsRepository(db);
    seasons.create({
      id: 'season-idem',
      mode: 'A',
      cartridge_id: 'outwit-island',
      seed: 42,
      vote_rules_json: '{"mode":"plurality"}',
      budget_usd: 0.4,
    });

    expect(() => runMigrations(db)).not.toThrow();
    expect(seasons.getById('season-idem')?.seed).toBe(42);
  });

  it('enforces foreign key constraints', () => {
    const agents = createAgentsRepository(db);
    expect(() =>
      agents.insertMany([
        {
          id: 'agent-orphan',
          season_id: 'non-existent-season',
          name: 'Ghost',
          archetype: 'strategist',
          persona_json: '{}',
        },
      ]),
    ).toThrow(/FOREIGN KEY/i);
  });

  it('round-trips seasons repository', () => {
    const seasons = createSeasonsRepository(db);

    const s1 = seasons.create({
      id: 's1',
      mode: 'A',
      cartridge_id: 'outwit-island',
      seed: 101,
      vote_rules_json: '{"mode":"plurality"}',
      budget_usd: 0.4,
      created_at: '2027-01-01T00:00:00.000Z',
      updated_at: '2027-01-01T00:00:00.000Z',
    });
    seasons.create({
      id: 's2',
      mode: 'B',
      cartridge_id: 'outwit-island',
      seed: 202,
      vote_rules_json: '{"mode":"majority"}',
      budget_usd: 0.5,
      created_at: '2027-01-01T01:00:00.000Z',
      updated_at: '2027-01-01T01:00:00.000Z',
    });

    expect(seasons.getById('s1')).toEqual(s1);
    expect(seasons.list().map((s) => s.id)).toEqual(['s2', 's1']);

    const updated = seasons.updateState('s1', {
      status: 'running',
      round: 2,
      slot: 3,
      winner_id: 'a1',
    });
    expect(updated?.status).toBe('running');
    expect(updated?.round).toBe(2);
    expect(updated?.slot).toBe(3);
    expect(updated?.winner_id).toBe('a1');

    const spent1 = seasons.addSpend('s1', 0.05);
    const spent2 = seasons.addSpend('s1', 0.03);
    expect(spent1?.spent_usd).toBeCloseTo(0.05, 6);
    expect(spent2?.spent_usd).toBeCloseTo(0.08, 6);
  });

  it('round-trips agents repository', () => {
    const seasons = createSeasonsRepository(db);
    const agents = createAgentsRepository(db);

    seasons.create({
      id: 's1',
      mode: 'A',
      cartridge_id: 'outwit-island',
      seed: 1,
      vote_rules_json: '{}',
      budget_usd: 0.4,
    });

    agents.insertMany([
      {
        id: 'a1',
        season_id: 's1',
        name: 'Maya',
        archetype: 'strategist',
        persona_json: '{"tone":"sharp"}',
        portrait_key: 'maya',
      },
      {
        id: 'a2',
        season_id: 's1',
        name: 'Leo',
        archetype: 'wildcard',
        persona_json: '{"tone":"chaotic"}',
      },
    ]);

    expect(agents.getBySeason('s1')).toHaveLength(2);
    expect(agents.getById('a1')?.name).toBe('Maya');

    const eliminated = agents.updateStatus('a2', 'eliminated', 3);
    expect(eliminated?.status).toBe('eliminated');
    expect(eliminated?.eliminated_round).toBe(3);
  });

  it('round-trips agent_notebooks repository', () => {
    const seasons = createSeasonsRepository(db);
    const agents = createAgentsRepository(db);
    const notebooks = createNotebooksRepository(db);

    seasons.create({
      id: 's1',
      mode: 'A',
      cartridge_id: 'outwit-island',
      seed: 1,
      vote_rules_json: '{}',
      budget_usd: 0.4,
    });
    agents.insertMany([
      {
        id: 'a1',
        season_id: 's1',
        name: 'Maya',
        archetype: 'strategist',
        persona_json: '{}',
      },
    ]);

    notebooks.upsert({
      agent_id: 'a1',
      season_id: 's1',
      summary_json: '{"goal":"win"}',
      token_estimate: 120,
      updated_round: 1,
    });
    expect(notebooks.getByAgent('a1')?.token_estimate).toBe(120);

    notebooks.upsert({
      agent_id: 'a1',
      season_id: 's1',
      summary_json: '{"goal":"blindside"}',
      token_estimate: 210,
      updated_round: 2,
    });
    expect(notebooks.getByAgent('a1')?.summary_json).toBe(
      '{"goal":"blindside"}',
    );
    expect(notebooks.getBySeason('s1')).toHaveLength(1);
  });

  it('round-trips trust_edges repository', () => {
    const seasons = createSeasonsRepository(db);
    const agents = createAgentsRepository(db);
    const trust = createTrustRepository(db);

    seasons.create({
      id: 's1',
      mode: 'A',
      cartridge_id: 'outwit-island',
      seed: 1,
      vote_rules_json: '{}',
      budget_usd: 0.4,
    });
    agents.insertMany([
      {
        id: 'a1',
        season_id: 's1',
        name: 'Maya',
        archetype: 'strategist',
        persona_json: '{}',
      },
      {
        id: 'a2',
        season_id: 's1',
        name: 'Leo',
        archetype: 'wildcard',
        persona_json: '{}',
      },
    ]);

    trust.upsertEdge({
      season_id: 's1',
      from_agent_id: 'a1',
      to_agent_id: 'a2',
      score: 40,
      updated_round: 1,
    });
    trust.upsertEdge({
      season_id: 's1',
      from_agent_id: 'a2',
      to_agent_id: 'a1',
      score: -10,
      updated_round: 1,
    });
    trust.upsertEdge({
      season_id: 's1',
      from_agent_id: 'a1',
      to_agent_id: 'a2',
      score: 65,
      updated_round: 2,
    });

    expect(trust.getEdge('s1', 'a1', 'a2')?.score).toBe(65);
    expect(trust.getEdge('s1', 'a2', 'a1')?.score).toBe(-10);
    expect(trust.getMatrixForSeason('s1')).toHaveLength(2);
  });

  it('round-trips leverage_cards repository including transfer and consume', () => {
    const seasons = createSeasonsRepository(db);
    const agents = createAgentsRepository(db);
    const cards = createCardsRepository(db);

    seasons.create({
      id: 's1',
      mode: 'A',
      cartridge_id: 'outwit-island',
      seed: 1,
      vote_rules_json: '{}',
      budget_usd: 0.4,
    });
    agents.insertMany([
      {
        id: 'a1',
        season_id: 's1',
        name: 'Maya',
        archetype: 'strategist',
        persona_json: '{}',
      },
      {
        id: 'a2',
        season_id: 's1',
        name: 'Leo',
        archetype: 'wildcard',
        persona_json: '{}',
      },
    ]);

    cards.create({
      id: 'c1',
      season_id: 's1',
      owner_agent_id: 'a1',
      kind: 'idol',
      label: 'Hidden Immunity Idol',
      charges: 2,
      visibility: 'secret',
      trigger_window: 'vote_reveal',
    });

    expect(cards.getBySeason('s1')).toHaveLength(1);
    expect(cards.getByOwner('s1', 'a1')).toHaveLength(1);

    const transferred = cards.transfer('c1', 'a2');
    expect(transferred?.owner_agent_id).toBe('a2');
    expect(cards.getByOwner('s1', 'a1')).toHaveLength(0);
    expect(cards.getByOwner('s1', 'a2')).toHaveLength(1);

    const afterFirstConsume = cards.consume('c1', '2027-01-01T02:00:00.000Z');
    expect(afterFirstConsume?.charges).toBe(1);
    expect(afterFirstConsume?.consumed_at).toBeNull();

    const afterSecondConsume = cards.consume('c1', '2027-01-01T03:00:00.000Z');
    expect(afterSecondConsume?.charges).toBe(0);
    expect(afterSecondConsume?.consumed_at).toBe('2027-01-01T03:00:00.000Z');
  });

  it('round-trips events repository with optional filters', () => {
    const seasons = createSeasonsRepository(db);
    const events = createEventsRepository(db);

    seasons.create({
      id: 's1',
      mode: 'A',
      cartridge_id: 'outwit-island',
      seed: 1,
      vote_rules_json: '{}',
      budget_usd: 0.4,
    });

    const e1 = events.append({
      season_id: 's1',
      round: 1,
      slot: 1,
      kind: 'narrative',
      zone: 'public',
      audience_json: '["*"]',
      payload_json: '{"text":"Day 1 begins"}',
    });
    const e2 = events.append({
      season_id: 's1',
      round: 1,
      slot: 2,
      kind: 'scramble',
      zone: 'witnessed',
      actor_id: 'a1',
      audience_json: '["a1","a2"]',
      payload_json: '{"text":"Whisper by the fire"}',
    });
    events.append({
      season_id: 's1',
      round: 2,
      slot: 3,
      kind: 'cutaway',
      zone: 'secret',
      actor_id: 'a1',
      audience_json: '["a1","__spectator__"]',
      payload_json: '{"text":"I will blindside Leo"}',
    });

    expect(events.listBySeason('s1')).toHaveLength(3);
    expect(events.listBySeason('s1', { afterSeq: e1.seq })).toHaveLength(2);
    expect(events.listBySeason('s1', { round: 1 })).toHaveLength(2);
    expect(events.listBySeason('s1', { zone: 'secret' })).toHaveLength(1);
    expect(
      events.listBySeason('s1', {
        afterSeq: e1.seq,
        round: 1,
        zone: 'witnessed',
      }),
    ).toEqual([e2]);
  });

  it('round-trips llm_usage repository with season and global totals', () => {
    const seasons = createSeasonsRepository(db);
    const usage = createUsageRepository(db);

    seasons.create({
      id: 's1',
      mode: 'A',
      cartridge_id: 'outwit-island',
      seed: 1,
      vote_rules_json: '{}',
      budget_usd: 0.4,
    });
    seasons.create({
      id: 's2',
      mode: 'A',
      cartridge_id: 'outwit-island',
      seed: 2,
      vote_rules_json: '{}',
      budget_usd: 0.4,
    });

    usage.record({
      season_id: 's1',
      round: 1,
      slot: 1,
      tier: 'narrative',
      provider: 'gemini',
      model: 'helium',
      input_tokens: 500,
      output_tokens: 150,
      cost_usd: 0.02,
      latency_ms: 420,
      fallback_used: false,
    });
    usage.record({
      season_id: 's1',
      round: 1,
      slot: 2,
      tier: 'scramble',
      provider: 'mock',
      model: 'mock-brain',
      input_tokens: 300,
      output_tokens: 200,
      cost_usd: 0.01,
      latency_ms: 5,
      fallback_used: true,
    });
    usage.record({
      season_id: 's2',
      round: 1,
      slot: 1,
      tier: 'decision',
      provider: 'gemini',
      model: 'decision-2',
      input_tokens: 200,
      output_tokens: 50,
      cost_usd: 0.015,
      latency_ms: 180,
    });

    expect(usage.listBySeason('s1')).toHaveLength(2);
    expect(usage.listBySeason('s1')[1]?.fallback_used).toBe(1);

    const s1Totals = usage.getTotalsBySeason('s1');
    expect(s1Totals.calls).toBe(2);
    expect(s1Totals.input_tokens).toBe(800);
    expect(s1Totals.output_tokens).toBe(350);
    expect(s1Totals.cost_usd).toBeCloseTo(0.03, 6);

    expect(usage.getGlobalSpend()).toBeCloseTo(0.045, 6);
  });
});
