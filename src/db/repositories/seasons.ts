import type Database from 'better-sqlite3';

export type SeasonMode = 'A' | 'B' | 'C' | 'D' | 'E';
export type SeasonStatus =
  | 'setup'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed';

export interface SeasonRow {
  id: string;
  mode: SeasonMode;
  cartridge_id: string;
  status: SeasonStatus;
  round: number;
  slot: number;
  seed: number;
  vote_rules_json: string;
  spent_usd: number;
  budget_usd: number;
  winner_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateSeasonInput {
  id: string;
  mode: SeasonMode;
  cartridge_id: string;
  status?: SeasonStatus;
  round?: number;
  slot?: number;
  seed: number;
  vote_rules_json: string;
  spent_usd?: number;
  budget_usd: number;
  winner_id?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface UpdateSeasonStateInput {
  status?: SeasonStatus;
  round?: number;
  slot?: number;
  winner_id?: string | null;
  updated_at?: string;
}

export function createSeasonsRepository(db: Database.Database) {
  const insertStmt = db.prepare(`
    INSERT INTO seasons (
      id, mode, cartridge_id, status, round, slot, seed,
      vote_rules_json, spent_usd, budget_usd, winner_id,
      created_at, updated_at
    ) VALUES (
      @id, @mode, @cartridge_id, @status, @round, @slot, @seed,
      @vote_rules_json, @spent_usd, @budget_usd, @winner_id,
      @created_at, @updated_at
    )
  `);

  const getByIdStmt = db.prepare(`
    SELECT
      id, mode, cartridge_id, status, round, slot, seed,
      vote_rules_json, spent_usd, budget_usd, winner_id,
      created_at, updated_at
    FROM seasons
    WHERE id = ?
  `);

  const listStmt = db.prepare(`
    SELECT
      id, mode, cartridge_id, status, round, slot, seed,
      vote_rules_json, spent_usd, budget_usd, winner_id,
      created_at, updated_at
    FROM seasons
    ORDER BY created_at DESC, id DESC
  `);

  const updateStateStmt = db.prepare(`
    UPDATE seasons
    SET
      status = @status,
      round = @round,
      slot = @slot,
      winner_id = @winner_id,
      updated_at = @updated_at
    WHERE id = @id
  `);

  const addSpendStmt = db.prepare(`
    UPDATE seasons
    SET
      spent_usd = spent_usd + @delta_usd,
      updated_at = @updated_at
    WHERE id = @id
  `);

  return {
    create(input: CreateSeasonInput): SeasonRow {
      const now = new Date().toISOString();
      const row: SeasonRow = {
        id: input.id,
        mode: input.mode,
        cartridge_id: input.cartridge_id,
        status: input.status ?? 'setup',
        round: input.round ?? 1,
        slot: input.slot ?? 1,
        seed: input.seed,
        vote_rules_json: input.vote_rules_json,
        spent_usd: input.spent_usd ?? 0,
        budget_usd: input.budget_usd,
        winner_id: input.winner_id ?? null,
        created_at: input.created_at ?? now,
        updated_at: input.updated_at ?? now,
      };
      insertStmt.run(row);
      return row;
    },

    getById(id: string): SeasonRow | undefined {
      return getByIdStmt.get(id) as SeasonRow | undefined;
    },

    list(): SeasonRow[] {
      return listStmt.all() as SeasonRow[];
    },

    updateState(
      id: string,
      patch: UpdateSeasonStateInput,
    ): SeasonRow | undefined {
      const existing = getByIdStmt.get(id) as SeasonRow | undefined;
      if (!existing) {
        return undefined;
      }
      const next = {
        id,
        status: patch.status ?? existing.status,
        round: patch.round ?? existing.round,
        slot: patch.slot ?? existing.slot,
        winner_id:
          patch.winner_id !== undefined ? patch.winner_id : existing.winner_id,
        updated_at: patch.updated_at ?? new Date().toISOString(),
      };
      updateStateStmt.run(next);
      return {
        ...existing,
        ...next,
      };
    },

    addSpend(id: string, deltaUsd: number): SeasonRow | undefined {
      const updatedAt = new Date().toISOString();
      const result = addSpendStmt.run({
        id,
        delta_usd: deltaUsd,
        updated_at: updatedAt,
      });
      if (result.changes === 0) {
        return undefined;
      }
      return getByIdStmt.get(id) as SeasonRow | undefined;
    },
  };
}
