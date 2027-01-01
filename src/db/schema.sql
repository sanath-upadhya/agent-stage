-- agent-stage SQLite WAL Schema (Idempotent)

CREATE TABLE IF NOT EXISTS seasons (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  cartridge_id TEXT NOT NULL,
  status TEXT NOT NULL,
  round INTEGER NOT NULL,
  slot INTEGER NOT NULL,
  seed INTEGER NOT NULL,
  vote_rules_json TEXT NOT NULL,
  spent_usd REAL NOT NULL DEFAULT 0,
  budget_usd REAL NOT NULL,
  winner_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  archetype TEXT NOT NULL,
  persona_json TEXT NOT NULL,
  status TEXT NOT NULL,
  eliminated_round INTEGER,
  portrait_key TEXT
);

CREATE INDEX IF NOT EXISTS idx_agents_season_id
  ON agents (season_id);

CREATE TABLE IF NOT EXISTS agent_notebooks (
  agent_id TEXT PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
  season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  summary_json TEXT NOT NULL,
  token_estimate INTEGER NOT NULL,
  updated_round INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_notebooks_season_id
  ON agent_notebooks (season_id);

CREATE TABLE IF NOT EXISTS trust_edges (
  season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  from_agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  to_agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  score INTEGER NOT NULL,
  updated_round INTEGER NOT NULL,
  PRIMARY KEY (season_id, from_agent_id, to_agent_id)
);

CREATE TABLE IF NOT EXISTS leverage_cards (
  id TEXT PRIMARY KEY,
  season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  owner_agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  charges INTEGER NOT NULL,
  visibility TEXT NOT NULL,
  trigger_window TEXT NOT NULL,
  consumed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_leverage_cards_season_id
  ON leverage_cards (season_id);

CREATE INDEX IF NOT EXISTS idx_leverage_cards_owner_agent_id
  ON leverage_cards (owner_agent_id);

CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  round INTEGER NOT NULL,
  slot INTEGER NOT NULL,
  kind TEXT NOT NULL,
  zone TEXT NOT NULL,
  actor_id TEXT,
  audience_json TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_season_seq
  ON events (season_id, seq);

CREATE INDEX IF NOT EXISTS idx_events_season_round_slot
  ON events (season_id, round, slot);

CREATE TABLE IF NOT EXISTS llm_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  round INTEGER NOT NULL,
  slot INTEGER NOT NULL,
  tier TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  cost_usd REAL NOT NULL,
  latency_ms INTEGER NOT NULL,
  fallback_used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_llm_usage_season_id
  ON llm_usage (season_id);
