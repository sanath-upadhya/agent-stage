import type Database from 'better-sqlite3';

export type AgentStatus = 'active' | 'eliminated' | 'jury';

export interface AgentRow {
  id: string;
  season_id: string;
  name: string;
  archetype: string;
  persona_json: string;
  status: AgentStatus;
  eliminated_round: number | null;
  portrait_key: string | null;
}

export interface CreateAgentInput {
  id: string;
  season_id: string;
  name: string;
  archetype: string;
  persona_json: string;
  status?: AgentStatus;
  eliminated_round?: number | null;
  portrait_key?: string | null;
}

export function createAgentsRepository(db: Database.Database) {
  const insertStmt = db.prepare(`
    INSERT INTO agents (
      id, season_id, name, archetype, persona_json,
      status, eliminated_round, portrait_key
    ) VALUES (
      @id, @season_id, @name, @archetype, @persona_json,
      @status, @eliminated_round, @portrait_key
    )
  `);

  const insertManyTx = db.transaction((rows: AgentRow[]) => {
    for (const row of rows) {
      insertStmt.run(row);
    }
  });

  const getBySeasonStmt = db.prepare(`
    SELECT
      id, season_id, name, archetype, persona_json,
      status, eliminated_round, portrait_key
    FROM agents
    WHERE season_id = ?
    ORDER BY id ASC
  `);

  const getByIdStmt = db.prepare(`
    SELECT
      id, season_id, name, archetype, persona_json,
      status, eliminated_round, portrait_key
    FROM agents
    WHERE id = ?
  `);

  const updateStatusStmt = db.prepare(`
    UPDATE agents
    SET
      status = @status,
      eliminated_round = @eliminated_round
    WHERE id = @id
  `);

  return {
    insertMany(inputs: CreateAgentInput[]): AgentRow[] {
      const rows: AgentRow[] = inputs.map((input) => ({
        id: input.id,
        season_id: input.season_id,
        name: input.name,
        archetype: input.archetype,
        persona_json: input.persona_json,
        status: input.status ?? 'active',
        eliminated_round: input.eliminated_round ?? null,
        portrait_key: input.portrait_key ?? null,
      }));
      insertManyTx(rows);
      return rows;
    },

    getBySeason(seasonId: string): AgentRow[] {
      return getBySeasonStmt.all(seasonId) as AgentRow[];
    },

    getById(id: string): AgentRow | undefined {
      return getByIdStmt.get(id) as AgentRow | undefined;
    },

    updateStatus(
      id: string,
      status: AgentStatus,
      eliminatedRound: number | null = null,
    ): AgentRow | undefined {
      const result = updateStatusStmt.run({
        id,
        status,
        eliminated_round: eliminatedRound,
      });
      if (result.changes === 0) {
        return undefined;
      }
      return getByIdStmt.get(id) as AgentRow | undefined;
    },
  };
}
