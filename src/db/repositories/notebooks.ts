import type Database from 'better-sqlite3';

export interface AgentNotebookRow {
  agent_id: string;
  season_id: string;
  summary_json: string;
  token_estimate: number;
  updated_round: number;
}

export function createNotebooksRepository(db: Database.Database) {
  const upsertStmt = db.prepare(`
    INSERT INTO agent_notebooks (
      agent_id, season_id, summary_json, token_estimate, updated_round
    ) VALUES (
      @agent_id, @season_id, @summary_json, @token_estimate, @updated_round
    )
    ON CONFLICT(agent_id) DO UPDATE SET
      season_id = excluded.season_id,
      summary_json = excluded.summary_json,
      token_estimate = excluded.token_estimate,
      updated_round = excluded.updated_round
  `);

  const getByAgentStmt = db.prepare(`
    SELECT agent_id, season_id, summary_json, token_estimate, updated_round
    FROM agent_notebooks
    WHERE agent_id = ?
  `);

  const getBySeasonStmt = db.prepare(`
    SELECT agent_id, season_id, summary_json, token_estimate, updated_round
    FROM agent_notebooks
    WHERE season_id = ?
    ORDER BY agent_id ASC
  `);

  return {
    upsert(row: AgentNotebookRow): AgentNotebookRow {
      upsertStmt.run(row);
      return row;
    },

    getByAgent(agentId: string): AgentNotebookRow | undefined {
      return getByAgentStmt.get(agentId) as AgentNotebookRow | undefined;
    },

    getBySeason(seasonId: string): AgentNotebookRow[] {
      return getBySeasonStmt.all(seasonId) as AgentNotebookRow[];
    },
  };
}
