# `agent-stage` Task Plan (Fri–Sun MVP)

Sequential, small, self-contained feature slices. Each slice ends with a clean build and passing Vitest suite so it can be executed in its own fresh feature chat.

---

## Phase 1: Core Engine, SQLite (WAL), & LLM Router

- [ ] **1.1 Project Bootstrap & Tooling**
  - Initialize `package.json`, `tsconfig.json`, `next.config.ts` (`output: 'standalone'`), `vitest.config.ts`, `.gitignore`, `.env.example`, and minimal `src/app/api/health/route.ts`.
  - Dependencies: `next`, `react`, `react-dom`, `zod`, `better-sqlite3`, `vitest`, `@types/better-sqlite3`, `tsx`, `tailwindcss`.
  - **Done when:** `npm run typecheck`, `npm test`, and `npm run build` succeed.

- [ ] **1.2 SQLite WAL Layer & Schema**
  - Implement `src/db/client.ts` (WAL, `busy_timeout=5000`, `synchronous=NORMAL`, `foreign_keys=ON`), `src/db/schema.sql`, `src/db/migrate.ts`, and typed repositories under `src/db/repositories/`.
  - Cover `seasons`, `agents`, `agent_notebooks`, `trust_edges`, `leverage_cards`, `events`, and `llm_usage`.
  - **Done when:** Unit/integration tests in `tests/db/` pass against a temp SQLite file (and verify WAL mode).

- [ ] **1.3 Shared Engine Primitives (Zones, PRNG, Trust, Memory, Leverage)**
  - Implement `src/engine/types.ts`, `prng.ts`, `zones.ts`, `trust.ts`, `memory.ts` (~250-token O(1) notebook capper), and `leverage.ts` (generic `LeverageCard` lifecycle).
  - Strictly enforce `public` / `witnessed` / `secret` visibility filtering.
  - **Done when:** `tests/engine/` verifies zero secret leakage, notebook token bounds, trust clamping, and card consumption.

- [ ] **1.4 Configurable Vote Rules Engine**
  - Implement `src/engine/voting.ts` supporting `plurality` / `majority`, `allow_self_vote`, `card_nullification` (idol/immunity), `extra_vote` / `block_vote`, `revote_on_tie`, `deadlock` (`rock_draw` / `coin_flip` / `fire_making`), and `jury_vote`.
  - **Done when:** `tests/engine/voting.test.ts` covers standard tally, idol nullification, tie → revote → deadlock, and jury finale deterministically.

- [ ] **1.5 LLM Router, Budget Guard & Deterministic `MockBrain`**
  - Implement `src/llm/types.ts`, `pricing.ts`, `mock-brain.ts`, and `router.ts` (tier routing, budget cap, retry + 1 JSON repair, circuit breaker, usage ledger hook).
  - **Done when:** `tests/llm/router.test.ts` verifies deterministic `MockBrain` output, fallback on simulated 429/5xx, circuit breaker opening, and budget cap cutoff.

- [ ] **1.6 Real LLM Provider Adapters**
  - Implement `src/llm/providers/gemini.ts` (paid `helium` / `3.5-flash-lite` / `decision-2` + free tier), `openrouter.ts` (`:free`), and `groq.ts` (free tier) using standard `fetch` (zero heavy SDK bloat).
  - Wire provider chain order in `src/llm/router.ts`.
  - **Done when:** Mocked-`fetch` tests verify request/response normalization, timeout handling, and cascade order: Gemini paid → Gemini free → OpenRouter `:free` → Groq free → `MockBrain`.

---

## Phase 2: Scramble Primitive, Mode A ("Outwit Island") & API

- [ ] **2.1 Single-Call Off-Screen Scramble & Context Assembler**
  - Implement `src/engine/context.ts` (zone-gated prompt builder using O(1) notebooks + trust edges + cards) and `src/engine/scramble.ts` (single batched JSON call + Zod validation + ownership/zone invariant enforcement).
  - **Done when:** `tests/engine/scramble.test.ts` verifies a full round of multi-agent scramble parses cleanly, rejects illegal card plays, and never leaks `secret` events to non-owners.

- [ ] **2.2 Mode Plugin Registry & `outwit-island.json` Cartridge**
  - Implement `src/modes/types.ts`, `src/modes/registry.ts`, `src/modes/arena/cartridge.ts`, and `cartridges/outwit-island.json` (8 distinct castaways, locations, idol/extra-vote cards, vote rule preset).
  - **Done when:** Cartridge loads and validates strictly with Zod via Vitest.

- [ ] **2.3 Mode A Engine Runner & Headless Season CLI**
  - Implement `src/modes/arena/prompts.ts`, `src/modes/arena/index.ts` (3 slots/round: Camp/Immunity → Off-Screen Scramble → Tribal Council Vote + Final Jury), and `src/cli/run-season.ts`.
  - **Done when:** `tests/modes/arena.test.ts` runs a full seeded Mode A season end-to-end on `MockBrain` to a valid winner, with deterministic replay and bounded token counts. `npx tsx src/cli/run-season.ts --mock` prints a readable season transcript + cost summary.

- [ ] **2.4 REST API & SSE Live Event Stream**
  - Implement Route Handlers under `src/app/api/`:
    - `GET /api/cartridges`
    - `GET/POST /api/seasons`
    - `GET/PATCH /api/seasons/:id`
    - `POST /api/seasons/:id/step` (with single-flight per-season lock returning `409` on overlap)
    - `GET /api/seasons/:id/stream` (SSE live updates)
    - `GET /api/seasons/:id/replay` (zone-filterable)
  - **Done when:** API integration tests cover create → step through slots → replay → health check, with proper error shapes.

---

## Phase 3: Mode A Playable UI, 2.5D Backdrop & VPS Deploy

- [ ] **3.1 App Shell & Season Launcher (`src/app/page.tsx`)**
  - Build a clean dark-mode theatrical shell, season creation modal (select Mode A cartridge, provider mode: Auto vs `MockBrain`, seed, budget cap), active/completed season list, and `CostBadge`.
  - **Done when:** Users can create and open a Mode A season from the browser with live cost/status display.

- [ ] **3.2 Playable Stage & 4-Tab HUD (`src/app/seasons/[id]/page.tsx`)**
  - Follow [`docs/DESIGN.md`](./docs/DESIGN.md) (`docs/design/camp-day.jpg` and `tribal-night.jpg`).
  - Implement swappable `src/components/stage/SceneStage.tsx` and Mode A `IslandStage.tsx` (layered 2.5D backdrop, animated pawns, subtle Canvas 2D fire/water/smoke effects, pan & zoom; no raw Three.js/WebGL).
  - Implement `AppShell.tsx` with accessible 4-tab navigation (`Map`, `Whisper Chat`, `Tribal Vote`, `Ledger`), dark-glass HUD overlays with amber/ember accents, `WhisperFeed.tsx`, and Step / Auto-Play / Pause controls wired to SSE.
  - **Done when:** Watching a full Mode A season advance slot-by-slot in the browser matches the design spec, respects `prefers-reduced-motion`, and works cleanly on mobile with zero console errors.

- [ ] **3.3 Inspector Tabs & Native `<dialog>` Modals**
  - Implement `VotePanel.tsx` (Tribal Vote action/reveal panel with parchment ballots, idol nullification, tie/revote indicator) and `LedgerPanel.tsx` (`TrustMatrix.tsx`, `NotebookDrawer.tsx`, `LeverageCard` inventory, game logs).
  - Implement accessible native `<dialog>` modals (light-dismiss + `Escape`): `ConfessionalDialog.tsx` (Cutaway Cam quote + portrait) and `RouterStatusDialog.tsx` (LLM router spend/provider status & fallback drawer).
  - **Done when:** Dramatic irony inspection, keyboard tab navigation, and both light-dismiss `<dialog>` modals work seamlessly across rounds and replay.

- [ ] **3.4 Docker Packaging & Cloudflare Access Deploy**
  - Add multi-stage `Dockerfile`, `docker-compose.prod.yml` (`127.0.0.1:3700:3000`, `512m` memory limit, `/opt/agent-stage/data:/data`), and `DEPLOY.md` covering both `cloudflared` Zero Trust Access (recommended) and optional `server-edge/caddy/sites/stage.caddy`.
  - **Done when:** `docker build` produces a slim standalone image, container boots with `/api/health` returning `200`, SQLite persists across restarts, and memory stays well under 512 MB.

---

## Stretch Goal (Post-MVP)

- [ ] **B.1 Mode B: Director (Skeleton)**
  - Implement `src/modes/director/index.ts` reusing the exact same Social AI Engine, zones, notebooks, trust matrix, and `LeverageCard` primitives with user-injected plot twists / prompts.

## Deferred
- Mode C (Investigator), Mode D (Infiltrator), Mode E (Puppet-Master), and Mode F (explicitly deferred).
