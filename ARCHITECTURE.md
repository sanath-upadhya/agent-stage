# `agent-stage` Architecture

`agent-stage` is a self-hosted, multi-agent LLM social-simulation platform built around a single reusable **Social AI Engine**, data-driven **Scenario Cartridges**, and modular **Game Modes** (`A`–`E`; `F` deferred).

It is sized specifically to run comfortably on a single **1 vCPU / 1–2 GB RAM VPS** alongside existing services managed by [`server-edge`](../server-edge).

For the uniform 2.5D diorama style, dark-glass HUD palette, 4-tab layout, native `<dialog>` modals, and `<SceneStage />` / `<IslandStage />` contract across all modes (`A`–`E`), see **[`docs/DESIGN.md`](./docs/DESIGN.md)** (style references in [`docs/design/`](./docs/design/)).

---

## 1. Design Principles

1. **Engine / Mode / Cartridge separation**:
   - `src/engine/` owns the generic simulation primitives (zones, rounds, 3 action slots, trust matrix, O(1) notebooks, `LeverageCard`, vote rules, event log, replay).
   - `src/modes/` implements mode-specific phase choreography and victory conditions (`A: Arena / Survivor` for MVP; `B: Director` stretch; `C–E` later).
   - `cartridges/` holds pure, Zod-validated data (cast personas, starting relationships, map/backdrop locations, leverage definitions, vote rule presets, prompts/flavor).
2. **Strict information-zone isolation**: Every event, message, card transfer, and cutaway belongs to `public`, `witnessed` (scoped to explicit `observerIds[]`), or `secret` (scoped to `ownerId`). Prompt builders **only** query through a scoped visibility gate—agents can never leak secrets they did not observe.
3. **O(1) per-round token cost**: Agent memory is bounded to a **~250-token structured notebook** rewritten in place plus a compact numeric **trust matrix**. Prompt size does not grow with round count, enabling **~$0.12–0.40 per full season**.
4. **Single-call off-screen scramble**: Parallel off-camera conversations, plotting, and notebook updates for a round are resolved in **one batched structured-JSON LLM call**, dramatically cutting latency and cost on a 1 vCPU host.
5. **Deterministic fallback (`MockBrain`)**: Every simulation path can run offline with a seeded PRNG + deterministic `MockBrain` for fast Vitest suites, UI development, and zero-downtime degradation when upstream quotas run out.
6. **Lean single-process runtime**: Next.js (App Router, `standalone`) + SQLite in **WAL mode** (`better-sqlite3`). Zero Redis, zero Postgres daemon, minimal RAM footprint (~120–250 MB resident).

---

## 2. System Overview

```mermaid
flowchart TB
    User["Player / Spectator Browser"] --> CF["Cloudflare Access / Edge"]
    CF --> Caddy["server-edge Caddy (optional)\nor cloudflared tunnel"]
    Caddy -->|"127.0.0.1:3700"| Next["Next.js App Router\n(standalone Docker container)"]

    subgraph App["agent-stage Process (1 vCPU / 1-2 GB RAM)"]
        UI["UI Layer (src/app, src/components)\n2.5D Backdrop, Stage, Confessional, Cast Drawer"]
        API["Route Handlers (src/app/api/*)\nREST + SSE Live Event Stream"]
        Modes["Mode Plugins (src/modes/*)\nA: Arena | B: Director | C-E later"]
        Engine["Social AI Engine (src/engine/*)\nZones, Slots, Scramble, Vote, Leverage, Memory"]
        Router["Multi-Provider LLM Router (src/llm/*)\nBudget Guard, Circuit Breaker, Tier Cascade"]
        DB["SQLite WAL (src/db/*)\nbetter-sqlite3 + migrations"]
        Cart["Scenario Cartridges (cartridges/*)\nZod-validated JSON"]
    end

    User -. "SSE /api/seasons/:id/stream" .-> API
    UI --> API
    API --> Modes
    Modes --> Engine
    Cart --> Modes
    Engine --> Router
    Engine --> DB
    Router --> DB

    subgraph Providers["LLM Provider Cascade"]
        P1["1. Gemini Paid ($10 cap)\nhelium / 3.5-flash-lite / decision-2"]
        P2["2. Gemini Free"]
        P3["3. OpenRouter :free"]
        P4["4. Groq Free"]
        P5["5. MockBrain (local deterministic)"]
    end

    Router --> P1
    P1 -. "429 / 5xx / budget cap" .-> P2
    P2 -. "429 / 5xx" .-> P3
    P3 -. "429 / 5xx" .-> P4
    P4 -. "fallback" .-> P5
```

---

## 3. Core Social AI Engine & Shared Primitives

| Primitive | Representation | Notes |
|---|---|---|
| **Visibility Zones** | `public`, `witnessed`, `secret` | Every row in `events` has `zone` + `audience_ids` (JSON array of agent IDs, or `["*"]` for public, plus `["__spectator__"]` for dramatic irony in UI). Prompt assembly enforces SQL/filter gating. |
| **3 Action Slots / Round** | `slot: 1 \| 2 \| 3` | Each round gives agents 3 bounded beats (e.g., Camp/Gather, Scramble/Plot, Council/Action). Mode plugins label and constrain allowed actions per slot. |
| **Off-Screen Scramble** | Single batched JSON LLM call | Resolves concurrent private/witnessed pairs, whispers, rumors, `LeverageCard` plays/clues, and notebook deltas in one structured call validated by Zod. |
| **Cutaway Quotes** | Confessional records in `events` | Short 1–2 sentence in-character asides (`zone: 'secret'` to other agents, visible to spectator/player). |
| **O(1) Agent Notebooks** | ~250-token structured summary per agent | Capped fields (`goal`, `alliances`, `suspicions`, `recentFacts`, `nextMove`) truncated/validated at write time so prompt tokens stay constant across rounds. |
| **Trust Matrix** | `trust_edges(season_id, from_id, to_id, score, updated_round)` | Directed integer score `-100..+100` (clamped). Supports asymmetric trust, betrayal deltas, and UI heatmaps. |
| **`LeverageCard`** | Generic card instance in `leverage_cards` | `kind`: e.g. `immunity`, `idol`, `extra_vote`, `block_vote`, `clue`, `alibi`, `blackmail`, `key`. `charges`, `visibility`, `owner_id`, `trigger_window`. |
| **Configurable Vote Rules** | `VoteRuleConfig` (Zod schema) | Supports `plurality` / `majority`, `revote_on_tie`, `deadlock` (`rock_draw` / `fire_making` / `coin_flip`), `card_nullification`, `allow_self_vote`, `jury_vote`. |

### Round Execution Lifecycle (Mode A Example: Outwit Island)

```mermaid
sequenceDiagram
    participant C as Client / CLI
    participant M as Mode A Runner
    participant E as Social AI Engine
    participant R as LLM Router
    participant DB as SQLite (WAL)

    C->>M: advanceRound(seasonId)
    M->>DB: load snapshot + visible events + trust + cards
    Note over M,E: Slot 1 — Public Camp / Challenge
    E->>R: complete('narrative') for public beat
    R-->>E: public events + cutaway quotes
    E->>DB: commit events + ledger + trust deltas

    Note over M,E: Slot 2 — Off-Screen Scramble (Single Call)
    E->>E: filter each agent's visible context (public + witnessed + secret)
    E->>R: complete('scramble', JSON schema)
    R-->>E: conversations[], cardActions[], notebookDeltas[], trustDeltas[], cutaways[]
    E->>E: Zod validate & enforce ownership/zone invariants
    E->>DB: atomic transaction (events, notebooks, trust, cards)

    Note over M,E: Slot 3 — Vote / Tribal Council
    E->>R: complete('decision') for votes & card plays
    R-->>E: votes[], playedCards[]
    E->>E: applyVoteRules() (nullify, tally, tie/revote/deadlock)
    E->>DB: atomic transaction (elimination, events, snapshot)
    M-->>C: SSE event stream updates
```

---

## 4. Multi-Provider LLM Router

The router separates **task tier** from **provider**, allowing cheap/fast models for structured decisions and stronger creative models only where prose matters.

```mermaid
flowchart LR
    Req["LLMRequest\n(tier, schema, prompt, seed, maxTokens)"] --> Budget{"Season/Global\nBudget OK?"}
    Budget -- "No" --> Mock["MockBrain\n(deterministic PRNG)"]
    Budget -- "Yes" --> Cascade["Provider Chain\n(skip open circuit breakers)"]
    Cascade --> T1["Gemini Paid\nhelium / 3.5-flash-lite / decision-2"]
    T1 -- "ok" --> Validate["Zod Parse + Repair (1 retry)"]
    T1 -- "429 / timeout / 5xx" --> T2["Gemini Free"]
    T2 -- "ok" --> Validate
    T2 -- "fail" --> T3["OpenRouter :free"]
    T3 -- "ok" --> Validate
    T3 -- "fail" --> T4["Groq Free"]
    T4 -- "ok" --> Validate
    T4 -- "fail" --> Mock
    Validate -- "valid" --> Ledger["Write llm_usage row\n(tokens, cost_usd, latency_ms)"]
    Validate -- "invalid JSON" --> Mock
    Mock --> Ledger
```

### Routing Defaults (Configurable via Env / Cartridge)

- **`decision` tier** (votes, card triggers, quick scoring): `decision-2` (Gemini paid) → Gemini free → OpenRouter `:free` → Groq free → `MockBrain`.
- **`scramble` tier** (single-call batched off-screen JSON): `3.5-flash-lite` (Gemini paid) → Gemini free → OpenRouter `:free` → Groq free → `MockBrain`.
- **`narrative` tier** (dramatic council, finale, key cutaways): `helium` (Gemini paid) → `3.5-flash-lite` → Gemini free → OpenRouter `:free` → Groq free → `MockBrain`.
- **Budget guardrails**: `LLM_SEASON_BUDGET_USD` (default `0.40`), `LLM_GLOBAL_BUDGET_USD` (default `9.00` to stay safely inside `$10` credit).
- **Cost target**: ~$0.12–0.40 per full Mode A season depending on cast size and round count.

---

## 5. Data Model (SQLite WAL)

Single database file mounted at `/data/agent-stage.db` (configurable via `DATABASE_PATH`). Pragmas set at connection time:
`journal_mode = WAL`, `busy_timeout = 5000`, `synchronous = NORMAL`, `foreign_keys = ON`.

```mermaid
erDiagram
    SEASONS ||--o{ AGENTS : has
    SEASONS ||--o{ EVENTS : logs
    SEASONS ||--o{ TRUST_EDGES : tracks
    SEASONS ||--o{ LEVERAGE_CARDS : contains
    SEASONS ||--o{ LLM_USAGE : meters
    AGENTS ||--o| AGENT_NOTEBOOKS : owns

    SEASONS {
        text id PK
        text mode "A|B|C|D|E"
        text cartridge_id
        text status "setup|running|paused|completed|failed"
        int round
        int slot "1|2|3"
        int seed
        text vote_rules_json
        real spent_usd
        real budget_usd
        text winner_id
        text created_at
        text updated_at
    }

    AGENTS {
        text id PK
        text season_id FK
        text name
        text archetype
        text persona_json
        text status "active|eliminated|jury"
        int eliminated_round
        text portrait_key
    }

    AGENT_NOTEBOOKS {
        text agent_id PK, FK
        text season_id FK
        text summary_json "~250 tokens capped"
        int token_estimate
        int updated_round
    }

    TRUST_EDGES {
        text season_id PK, FK
        text from_agent_id PK, FK
        text to_agent_id PK, FK
        int score "-100..100"
        int updated_round
    }

    LEVERAGE_CARDS {
        text id PK
        text season_id FK
        text owner_agent_id FK
        text kind
        text label
        int charges
        text visibility "public|secret"
        text trigger_window
        text consumed_at
    }

    EVENTS {
        int seq PK
        text season_id FK
        int round
        int slot
        text kind "narrative|scramble|vote|elimination|card|cutaway|system"
        text zone "public|witnessed|secret"
        text actor_id
        text audience_json "agent ids or [*]"
        text payload_json
        text created_at
    }

    LLM_USAGE {
        int id PK
        text season_id FK
        int round
        int slot
        text tier "decision|scramble|narrative"
        text provider
        text model
        int input_tokens
        int output_tokens
        real cost_usd
        int latency_ms
        int fallback_used
        text created_at
    }
```

---

## 6. Folder Structure

```text
agent-stage/
├── ARCHITECTURE.md
├── TASKS.md
├── package.json
├── tsconfig.json
├── next.config.ts              # output: 'standalone', serverExternalPackages: ['better-sqlite3']
├── vitest.config.ts
├── Dockerfile                  # multi-stage node:22-alpine/slim, non-root, /data volume
├── docker-compose.prod.yml     # binds 127.0.0.1:3700:3000, memory limit 512m
├── .env.example
│
├── cartridges/                 # Pure data-driven Scenario Cartridges
│   ├── schema.ts               # Re-exports Zod schema for cartridge validation
│   └── outwit-island.json      # Mode A MVP cartridge (8 castaways, island locations, idols)
│
├── src/
│   ├── db/                     # SQLite WAL persistence layer (no React imports)
│   │   ├── client.ts           # Singleton WAL connection + PRAGMAs
│   │   ├── schema.sql          # Idempotent DDL migrations
│   │   ├── migrate.ts          # Migration runner
│   │   └── repositories/       # seasons, agents, notebooks, trust, cards, events, usage
│   │
│   ├── llm/                    # Multi-provider LLM router (no React imports)
│   │   ├── types.ts            # LLMRequest, LLMResponse, Provider, TaskTier
│   │   ├── router.ts           # Cascade, budget guard, circuit breaker, retry/repair
│   │   ├── pricing.ts          # Cost-per-1M token table + estimator
│   │   ├── mock-brain.ts       # Seeded deterministic MockBrain for tests & offline mode
│   │   └── providers/
│   │       ├── gemini.ts       # Gemini paid (helium/3.5-flash-lite/decision-2) + free
│   │       ├── openrouter.ts   # OpenRouter :free models
│   │       └── groq.ts         # Groq free tier
│   │
│   ├── engine/                 # Reusable Social AI Engine (mode-agnostic, no React imports)
│   │   ├── types.ts            # Shared domain types & Zod schemas
│   │   ├── prng.ts             # Seeded deterministic PRNG (mulberry32)
│   │   ├── zones.ts            # Visibility gating (public/witnessed/secret)
│   │   ├── memory.ts           # ~250-token O(1) notebook builder & token capper
│   │   ├── trust.ts            # Trust matrix clamp, deltas, alliance metrics
│   │   ├── leverage.ts         # Generic LeverageCard draw/transfer/play/nullify
│   │   ├── voting.ts           # Configurable VoteRule engine (ties, revote, deadlock, jury)
│   │   ├── scramble.ts         # Single-call off-screen scramble prompt + Zod validator
│   │   └── context.ts          # Agent prompt context assembler (enforces zone isolation)
│   │
│   ├── modes/                  # Modular Game Mode plugins
│   │   ├── registry.ts         # Mode lookup (A..E; F deferred)
│   │   ├── types.ts            # ModePlugin interface
│   │   ├── arena/              # Mode A: "Outwit Island" (MVP)
│   │   │   ├── index.ts        # 3-slot round loop, immunity, tribal council, finale
│   │   │   ├── prompts.ts      # Mode A prompt templates
│   │   │   └── cartridge.ts    # Mode A cartridge loader & validator
│   │   └── director/           # Mode B: Director (stretch goal)
│   │       └── index.ts
│   │
│   ├── app/                    # Next.js App Router (UI + API)
│   │   ├── layout.tsx
│   │   ├── globals.css
│   │   ├── page.tsx            # Season launcher / list / cost summary
│   │   ├── seasons/[id]/
│   │   │   └── page.tsx        # Mode A playable stage (2.5D backdrop + controls)
│   │   └── api/
│   │       ├── health/route.ts         # GET /api/health (liveness + DB check)
│   │       ├── cartridges/route.ts     # GET /api/cartridges
│   │       └── seasons/
│   │           ├── route.ts            # GET/POST /api/seasons
│   │           └── [id]/
│   │               ├── route.ts        # GET/PATCH /api/seasons/:id
│   │               ├── step/route.ts   # POST /api/seasons/:id/step (advance slot/round)
│   │               ├── vote/route.ts   # POST /api/seasons/:id/vote (optional player action)
│   │               ├── stream/route.ts # GET /api/seasons/:id/stream (SSE updates)
│   │               └── replay/route.ts # GET /api/seasons/:id/replay (filtered by zone)
│   │
│   ├── components/             # React UI components (see docs/DESIGN.md)
│   │   ├── stage/
│   │   │   ├── SceneStage.tsx  # Generic swappable stage contract (2.5D now, 3D later)
│   │   │   └── IslandStage.tsx # Mode A 2.5D diorama (backdrop, pawns, Canvas 2D FX, pan/zoom)
│   │   ├── AppShell.tsx        # Top bar, 4-tab nav (Map, Whisper Chat, Tribal Vote, Ledger)
│   │   ├── CastRow.tsx         # Agent avatars, status, active speaker/immunity indicator
│   │   ├── WhisperFeed.tsx     # Public/Witnessed/Secret filterable comms feed
│   │   ├── VotePanel.tsx       # Tribal Vote action/reveal panel + parchment ballots
│   │   ├── LedgerPanel.tsx     # Agent notebooks, trust matrix, leverage cards, game logs
│   │   ├── TrustMatrix.tsx     # Compact directed trust heatmap (-100..+100)
│   │   ├── NotebookDrawer.tsx  # Inspect any agent's ~250-token notebook + LeverageCards
│   │   ├── ConfessionalDialog.tsx # Native <dialog> (light-dismiss) Confessional / Cutaway Cam
│   │   └── RouterStatusDialog.tsx # Native <dialog> (light-dismiss) LLM Router & spend drawer
│   │
│   └── cli/
│       └── run-season.ts       # Headless CLI runner for fast MockBrain / live-LLM runs
│
└── tests/
    ├── engine/                 # zones, memory, trust, voting, leverage, scramble
    ├── llm/                    # router cascade, circuit breaker, budget guard, MockBrain
    ├── db/                     # WAL pragmas, migrations, repository round-trips
    └── modes/arena.test.ts     # Full deterministic Mode A season smoke test
```

---

## 7. Deployment Topology (`server-edge` Integration)

From inspecting [`server-edge`](../server-edge), existing VPS local port allocations are:
- `127.0.0.1:3000` — Hold'em (`poker.sanathupadhya.com`)
- `127.0.0.1:3200` — Churn of Ages (`churn.sanathupadhya.com`)
- `127.0.0.1:3300` — Personal site contact sender
- `127.0.0.1:3400` — Cricket Predictor (`cricket.sanathupadhya.com`)
- `127.0.0.1:3500` — Mind Palace (`mind.sanathupadhya.com`)
- `127.0.0.1:3600` — App controls (`app-switch`)

**`agent-stage` port:** `127.0.0.1:3700` (hostname e.g. `stage.sanathupadhya.com`).

### Cloudflare Access Options
- **Option 1 (Recommended — minimal changes to existing grey-cloud sites):** Run `cloudflared` (Cloudflare Tunnel) on the VPS pointing `stage.sanathupadhya.com` → `http://127.0.0.1:3700`, gated by a Cloudflare Zero Trust Access application (email allowlist). Zero changes to `server-edge` Caddy or `ufw`, and no direct origin exposure.
- **Option 2 (Via `server-edge` Caddy):** Add `caddy/sites/stage.caddy` proxying to `127.0.0.1:3700` with `app_security_headers` and rate limits. Note per `server-edge/caddy/sites/_rate-limits.caddy`: if switched to Cloudflare orange-cloud (Proxied), configure `trusted_proxies` + `client_ip_headers CF-Connecting-IP` in Caddy's global block so rate limits key on the real visitor IP.

### Resource Budget (1 vCPU / 1–2 GB RAM)
- `agent-stage` Docker container: `mem_limit: 512m`, `NODE_OPTIONS=--max-old-space-size=384`
- Single-flight step lock per season (`POST /step` returns `409 Conflict` if a step is already running) so concurrent clicks cannot exhaust RAM or LLM quota.
- SQLite DB mounted at host volume `/opt/agent-stage/data:/data`.
