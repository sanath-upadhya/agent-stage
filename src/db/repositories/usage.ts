import type Database from 'better-sqlite3';

export type UsageTier = 'decision' | 'scramble' | 'narrative';

export interface LlmUsageRow {
  id: number;
  season_id: string;
  round: number;
  slot: number;
  tier: UsageTier;
  provider: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  latency_ms: number;
  fallback_used: number;
  created_at: string;
}

export interface RecordUsageInput {
  season_id: string;
  round: number;
  slot: number;
  tier: UsageTier;
  provider: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  latency_ms: number;
  fallback_used?: boolean | number;
  created_at?: string;
}

export interface SeasonUsageTotals {
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  calls: number;
}

export function createUsageRepository(db: Database.Database) {
  const insertStmt = db.prepare(`
    INSERT INTO llm_usage (
      season_id, round, slot, tier, provider, model,
      input_tokens, output_tokens, cost_usd, latency_ms,
      fallback_used, created_at
    ) VALUES (
      @season_id, @round, @slot, @tier, @provider, @model,
      @input_tokens, @output_tokens, @cost_usd, @latency_ms,
      @fallback_used, @created_at
    )
  `);

  const listBySeasonStmt = db.prepare(`
    SELECT
      id, season_id, round, slot, tier, provider, model,
      input_tokens, output_tokens, cost_usd, latency_ms,
      fallback_used, created_at
    FROM llm_usage
    WHERE season_id = ?
    ORDER BY id ASC
  `);

  const totalsBySeasonStmt = db.prepare(`
    SELECT
      COALESCE(SUM(input_tokens), 0) AS input_tokens,
      COALESCE(SUM(output_tokens), 0) AS output_tokens,
      COALESCE(SUM(cost_usd), 0) AS cost_usd,
      COUNT(*) AS calls
    FROM llm_usage
    WHERE season_id = ?
  `);

  const globalSpendStmt = db.prepare(`
    SELECT COALESCE(SUM(cost_usd), 0) AS cost_usd
    FROM llm_usage
  `);

  return {
    record(input: RecordUsageInput): LlmUsageRow {
      const createdAt = input.created_at ?? new Date().toISOString();
      const fallbackUsed = input.fallback_used ? 1 : 0;
      const result = insertStmt.run({
        season_id: input.season_id,
        round: input.round,
        slot: input.slot,
        tier: input.tier,
        provider: input.provider,
        model: input.model,
        input_tokens: input.input_tokens,
        output_tokens: input.output_tokens,
        cost_usd: input.cost_usd,
        latency_ms: input.latency_ms,
        fallback_used: fallbackUsed,
        created_at: createdAt,
      });
      return {
        id: Number(result.lastInsertRowid),
        season_id: input.season_id,
        round: input.round,
        slot: input.slot,
        tier: input.tier,
        provider: input.provider,
        model: input.model,
        input_tokens: input.input_tokens,
        output_tokens: input.output_tokens,
        cost_usd: input.cost_usd,
        latency_ms: input.latency_ms,
        fallback_used: fallbackUsed,
        created_at: createdAt,
      };
    },

    listBySeason(seasonId: string): LlmUsageRow[] {
      return listBySeasonStmt.all(seasonId) as LlmUsageRow[];
    },

    getTotalsBySeason(seasonId: string): SeasonUsageTotals {
      return totalsBySeasonStmt.get(seasonId) as SeasonUsageTotals;
    },

    getGlobalSpend(): number {
      const row = globalSpendStmt.get() as { cost_usd: number };
      return row.cost_usd;
    },
  };
}
