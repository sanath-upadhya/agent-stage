import type Database from 'better-sqlite3';

export type CardVisibility = 'public' | 'secret';

export interface LeverageCardRow {
  id: string;
  season_id: string;
  owner_agent_id: string;
  kind: string;
  label: string;
  charges: number;
  visibility: CardVisibility;
  trigger_window: string;
  consumed_at: string | null;
}

export interface CreateLeverageCardInput {
  id: string;
  season_id: string;
  owner_agent_id: string;
  kind: string;
  label: string;
  charges: number;
  visibility: CardVisibility;
  trigger_window: string;
  consumed_at?: string | null;
}

export function createCardsRepository(db: Database.Database) {
  const insertStmt = db.prepare(`
    INSERT INTO leverage_cards (
      id, season_id, owner_agent_id, kind, label,
      charges, visibility, trigger_window, consumed_at
    ) VALUES (
      @id, @season_id, @owner_agent_id, @kind, @label,
      @charges, @visibility, @trigger_window, @consumed_at
    )
  `);

  const getByIdStmt = db.prepare(`
    SELECT
      id, season_id, owner_agent_id, kind, label,
      charges, visibility, trigger_window, consumed_at
    FROM leverage_cards
    WHERE id = ?
  `);

  const getBySeasonStmt = db.prepare(`
    SELECT
      id, season_id, owner_agent_id, kind, label,
      charges, visibility, trigger_window, consumed_at
    FROM leverage_cards
    WHERE season_id = ?
    ORDER BY id ASC
  `);

  const getByOwnerStmt = db.prepare(`
    SELECT
      id, season_id, owner_agent_id, kind, label,
      charges, visibility, trigger_window, consumed_at
    FROM leverage_cards
    WHERE season_id = ? AND owner_agent_id = ?
    ORDER BY id ASC
  `);

  const consumeStmt = db.prepare(`
    UPDATE leverage_cards
    SET
      charges = CASE WHEN charges > 0 THEN charges - 1 ELSE 0 END,
      consumed_at = CASE WHEN charges <= 1 THEN @consumed_at ELSE consumed_at END
    WHERE id = @id
  `);

  const transferStmt = db.prepare(`
    UPDATE leverage_cards
    SET owner_agent_id = @new_owner_agent_id
    WHERE id = @id
  `);

  return {
    create(input: CreateLeverageCardInput): LeverageCardRow {
      const row: LeverageCardRow = {
        id: input.id,
        season_id: input.season_id,
        owner_agent_id: input.owner_agent_id,
        kind: input.kind,
        label: input.label,
        charges: input.charges,
        visibility: input.visibility,
        trigger_window: input.trigger_window,
        consumed_at: input.consumed_at ?? null,
      };
      insertStmt.run(row);
      return row;
    },

    getBySeason(seasonId: string): LeverageCardRow[] {
      return getBySeasonStmt.all(seasonId) as LeverageCardRow[];
    },

    getByOwner(seasonId: string, ownerAgentId: string): LeverageCardRow[] {
      return getByOwnerStmt.all(seasonId, ownerAgentId) as LeverageCardRow[];
    },

    consume(
      id: string,
      consumedAt: string = new Date().toISOString(),
    ): LeverageCardRow | undefined {
      const result = consumeStmt.run({ id, consumed_at: consumedAt });
      if (result.changes === 0) {
        return undefined;
      }
      return getByIdStmt.get(id) as LeverageCardRow | undefined;
    },

    transfer(id: string, newOwnerAgentId: string): LeverageCardRow | undefined {
      const result = transferStmt.run({
        id,
        new_owner_agent_id: newOwnerAgentId,
      });
      if (result.changes === 0) {
        return undefined;
      }
      return getByIdStmt.get(id) as LeverageCardRow | undefined;
    },
  };
}
