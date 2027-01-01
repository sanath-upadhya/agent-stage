# `agent-stage` Visual & UI Design Spec

This document defines the canonical visual language, layout, component boundaries, and accessibility standards for `agent-stage`. Keep it uniform across **all modes (`A`–`E`) and feature chats**.

## Visual Style References

| Phase / Mood | Reference |
|---|---|
| **Day / Camp (Warm Island Sunset)** | [`docs/design/camp-day.jpg`](./design/camp-day.jpg) |
| **Tribal Council / High-Tension (Torchlit Night)** | [`docs/design/tribal-night.jpg`](./design/tribal-night.jpg) |

---

## 1. Stage Style & Swappable Architecture

- **2.5D illustrated isometric diorama**:
  - Layered AI-generated art backdrop (matching `camp-day.jpg` / `tribal-night.jpg`).
  - Animated character pawns positioned on named zones (with speech bubbles / active-speaker ring / immunity badge).
  - Subtle **Canvas 2D** atmospheric overlays (flickering fire & embers, drifting torch smoke, gentle water shimmer).
  - Smooth **pan & zoom** on the stage viewport.
- **No raw Three.js / WebGL for MVP.** Keep bundle size, CPU, and GPU usage light on a 1 vCPU VPS and mobile browsers.
- **Stage Isolation (`<SceneStage />` / `<IslandStage />`)**:
  - Wrap the diorama inside a generic `<SceneStage />` interface (`src/components/stage/SceneStage.tsx`).
  - Mode A renders `<IslandStage />` behind that contract (`src/components/stage/IslandStage.tsx`).
  - Engine logic, API types, and HUD overlays **must not** depend on internal diorama coordinates or Canvas internals, so a full 3D renderer can be dropped in later without touching engine or HUD code.

---

## 2. Mood, Palette & Surfaces

- **Day / Camp phase**: Warm golden-hour island sunset over teal water, sand beach, bamboo shelter, stone well, and central campfire (`camp-day.jpg`).
- **Tribal Council / high-tension phases**: Deep indigo-slate jungle night lit by warm perimeter torches and a roaring central fire pit on a stone ring (`tribal-night.jpg`).
- **Dark-glass HUD overlays**:
  - Translucent dark slate / neutral glass panels (e.g., `rgba(18, 24, 30, 0.78)` with subtle `backdrop-blur-md`).
  - Crisp 1px low-contrast borders (e.g., `rgba(255, 248, 235, 0.14)`).
  - **Warm amber / ember accents** (e.g., `#E59A38` / `#F2B45B` primary highlight, `#C95F2B` danger/ember).
  - **Avoid** generic purple-on-dark neon gradients.
- **Parchment accent (optional diegetic touch)**: Vote ballots (`VoteReveal`) may use a warm parchment card inset inside a dark-glass frame, matching `tribal-night.jpg`.

---

## 3. Uniform Layout & Navigation

The top bar displays the **Scenario / Cartridge title**, **episode/day/phase badge**, **slot counter (`Slots: X/3`)**, **immunity / tension pill**, **Confessional Cam button**, and **LLM Router / Spend pill** (e.g. `gemini-helium • $0.14/$0.40`).

### 4 Core Tabs
Docked cleanly (bottom-center glass tab bar on desktop, responsive sticky bar on mobile):

1. **Map** — The `<SceneStage />` diorama + interactive zone markers, pawn positions, and subtle status sidebar (e.g., active castaway pills).
2. **Whisper Chat** — Filterable communication feed covering `public`, `witnessed`, and `secret` zones, plus live scramble chatter and tactical banter.
3. **Tribal Vote** — Action / voting panel: ballot reveal sequence, tie / revote / deadlock banners, `LeverageCard` play window, and vote confirmation.
4. **Ledger** — Unified inspector for ~250-token O(1) agent notebooks, directed **trust matrix** heatmap (`-100..+100`), `LeverageCard` inventory, and chronological game logs.

### Native `<dialog>` Modals (with light-dismiss)
Both secondary surfaces use semantic HTML `<dialog>` with backdrop click (light-dismiss), `Escape` close, and focus restoration:

1. **Confessional / Cutaway Cam** — Character portrait, archetype/status, in-character cutaway quote, round/slot stamp, and `REC` indicator styling.
2. **LLM Router / Spend & Provider Status Drawer** — Live `spent_usd / budget_usd` meter, budget cap slider/controls, active provider badge (Gemini paid → Gemini free → OpenRouter `:free` → Groq free → `MockBrain`), circuit-breaker state, and fallback indicator.

---

## 4. Accessibility & Responsive Standards

- **Semantic HTML**: `<header>`, `<main>`, `<nav>`, `<section>`, `<button>`, `<dialog>` — never clickable `<div>`s.
- **Accessible tabs**: `role="tablist"`, `role="tab"`, `role="tabpanel"`, `aria-selected`, `aria-controls`, roving `tabIndex`, and ArrowLeft / ArrowRight / Home / End keyboard navigation.
- **Native `<dialog>`**: Opened via `.showModal()`, closed via `Escape` or clicking the backdrop (light-dismiss), with clear accessible labels (`aria-labelledby`).
- **Reduced motion**: Respect `prefers-reduced-motion` for Canvas 2D embers/smoke, parallax, and ballot animations.
- **Contrast**: Maintain WCAG AA contrast on dark-glass surfaces (use crisp off-white/cream primary text and warm muted slate secondary text).
- **Mobile-friendly**: Responsive single-column / bottom-sheet stacking on narrow viewports so the stage, 4 tabs, and modals remain usable on phones.

---

## 5. Mode Reusability Contract (Modes A–E)

To keep the HUD shell uniform across all future modes (`A: Arena`, `B: Director`, `C: Investigator`, `D: Infiltrator`, `E: Puppet-Master`):

- **Swappable per Scenario Cartridge**:
  - Backdrop art (`day` and `tension/night` layers)
  - Zone labels & pawn coordinates
  - `LeverageCard` icons & display names
  - Theme accent tokens (amber/ember for Mode A; subtle palette shift for other cartridges)
- **Fixed / Shared across all modes**:
  - Top bar shell + Spend/Router pill
  - `<SceneStage />` wrapper contract
  - 4 core tabs (**Map**, **Whisper Chat**, **Tribal Vote**, **Ledger**)
  - Confessional / Cutaway Cam `<dialog>`
  - LLM Router / Spend `<dialog>`
