import type Database from 'better-sqlite3';

export interface TrustEdgeRow {
  season_id: string;
  from_agent_id: string;
  to_agent_id: string;
  score: number;
  updated_round: number;
}

export function createTrustRepository(db: Database.Database) {
  const upsertStmt = db.prepare(`
    INSERT INTO trust_edges (
      season_id, from_agent_id, to_agent_id, score, updated_round
    ) VALUES (
      @season_id, @from_agent_id, @to_agent_id, @score, @updated_round
    )
    ON CONFLICT(season_id, from_agent_id, to_agent_id) DO UPDATE SET
      score = excluded.score,
      updated_round = excluded.updated_round
  `);

  const getMatrixStmt = db.prepare(`
    SELECT season_id, from_agent_id, to_agent_id, score, updated_round
    FROM trust_edges
    WHERE season_id = ?
    ORDER BY from_agent_id ASC, to_agent_id ASC
  `);

  const getEdgeStmt = db.prepare(`
    SELECT season_id, from_agent_id, to_agent_id, score, updated_round
    FROM trust_edges
    WHERE season_id = ? AND from_agent_id = ? AND to_agent_id = ?
  `);

  return {
    upsertEdge(edge: TrustEdgeRow): TrustEdgeRow {
      upsertStmt.run(edge);
      return edge;
    },

    getMatrixForSeason(seasonId: string): TrustEdgeRow[] {
      return getMatrixStmt.all(seasonId) as TrustEdgeRow[];
    },

    getEdge(
      seasonId: string,
      fromAgentId: string,
      toAgentId: string,
    ): TrustEdgeRow | undefined {
      return getEdgeStmt.get(seasonId, fromAgentId, toAgentId) as
        | TrustEdgeRow
        | undefined;
    },
  };
}
