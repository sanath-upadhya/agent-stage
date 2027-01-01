import type Database from 'better-sqlite3';

export type EventKind =
  | 'narrative'
  | 'scramble'
  | 'vote'
  | 'elimination'
  | 'card'
  | 'cutaway'
  | 'system';

export type EventZone = 'public' | 'witnessed' | 'secret';

export interface EventRow {
  seq: number;
  season_id: string;
  round: number;
  slot: number;
  kind: EventKind;
  zone: EventZone;
  actor_id: string | null;
  audience_json: string;
  payload_json: string;
  created_at: string;
}

export interface AppendEventInput {
  season_id: string;
  round: number;
  slot: number;
  kind: EventKind;
  zone: EventZone;
  actor_id?: string | null;
  audience_json: string;
  payload_json: string;
  created_at?: string;
}

export interface ListEventsFilter {
  afterSeq?: number;
  round?: number;
  zone?: EventZone;
}

export function createEventsRepository(db: Database.Database) {
  const insertStmt = db.prepare(`
    INSERT INTO events (
      season_id, round, slot, kind, zone, actor_id,
      audience_json, payload_json, created_at
    ) VALUES (
      @season_id, @round, @slot, @kind, @zone, @actor_id,
      @audience_json, @payload_json, @created_at
    )
  `);

  const listFilteredStmt = db.prepare(`
    SELECT
      seq, season_id, round, slot, kind, zone, actor_id,
      audience_json, payload_json, created_at
    FROM events
    WHERE season_id = @season_id
      AND (@after_seq IS NULL OR seq > @after_seq)
      AND (@round IS NULL OR round = @round)
      AND (@zone IS NULL OR zone = @zone)
    ORDER BY seq ASC
  `);

  return {
    append(input: AppendEventInput): EventRow {
      const createdAt = input.created_at ?? new Date().toISOString();
      const actorId = input.actor_id ?? null;
      const result = insertStmt.run({
        season_id: input.season_id,
        round: input.round,
        slot: input.slot,
        kind: input.kind,
        zone: input.zone,
        actor_id: actorId,
        audience_json: input.audience_json,
        payload_json: input.payload_json,
        created_at: createdAt,
      });
      return {
        seq: Number(result.lastInsertRowid),
        season_id: input.season_id,
        round: input.round,
        slot: input.slot,
        kind: input.kind,
        zone: input.zone,
        actor_id: actorId,
        audience_json: input.audience_json,
        payload_json: input.payload_json,
        created_at: createdAt,
      };
    },

    listBySeason(seasonId: string, filters: ListEventsFilter = {}): EventRow[] {
      return listFilteredStmt.all({
        season_id: seasonId,
        after_seq: filters.afterSeq ?? null,
        round: filters.round ?? null,
        zone: filters.zone ?? null,
      }) as EventRow[];
    },
  };
}
