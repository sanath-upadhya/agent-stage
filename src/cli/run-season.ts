import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { EngineEvent } from '../engine/types';
import {
  DEFAULT_SEASON_BUDGET_USD,
  createDefaultLLMRouter,
  createLLMRouter,
  createMockBrain,
} from '../llm';
import {
  DEFAULT_FINALIST_COUNT,
  DEFAULT_MAX_ROUNDS,
  OUTWIT_ISLAND_CARTRIDGE_ID,
  loadArenaCartridge,
  runArenaSeason,
  type ArenaState,
  type ArenaUsageSummary,
} from '../modes/arena';

export interface RunSeasonCliArgs {
  live: boolean;
  seed: number;
  maxRounds: number;
  budgetUsd: number;
  finalistCount: number;
  cartridgeId: string;
  json: boolean;
  help: boolean;
}

const USAGE_TEXT = [
  'Usage: npx tsx src/cli/run-season.ts [options]',
  '',
  'Options:',
  '  --mock               Run locally on deterministic MockBrain (default)',
  '  --live               Run using multi-provider LLM router cascade (requires API keys)',
  '  --seed <int>         PRNG seed for deterministic runs (default: 42)',
  `  --rounds <int>       Safety maximum rounds guard (default: ${DEFAULT_MAX_ROUNDS})`,
  `  --budget <usd>       Season USD budget guardrail (default: ${DEFAULT_SEASON_BUDGET_USD})`,
  `  --finalists <int>    Number of finalists reaching Jury Vote (default: ${DEFAULT_FINALIST_COUNT})`,
  `  --cartridge <id>     Arena cartridge id (default: ${OUTWIT_ISLAND_CARTRIDGE_ID})`,
  '  --json               Output machine-readable JSON instead of transcript',
  '  -h, --help           Show this help text',
].join('\n');

function parseNumberArg(flag: string, raw: string | undefined): number {
  if (raw === undefined) {
    throw new Error(`Missing value for ${flag}`);
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new Error(`Invalid numeric value "${raw}" for ${flag}`);
  }
  return value;
}

export function parseCliArgs(argv: readonly string[]): RunSeasonCliArgs {
  let live = false;
  let explicitMock = false;
  let seed = 42;
  let maxRounds = DEFAULT_MAX_ROUNDS;
  let budgetUsd = DEFAULT_SEASON_BUDGET_USD;
  let finalistCount = DEFAULT_FINALIST_COUNT;
  let cartridgeId: string = OUTWIT_ISLAND_CARTRIDGE_ID;
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--mock') {
      explicitMock = true;
      live = false;
    } else if (arg === '--live') {
      if (!explicitMock) {
        live = true;
      }
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--seed') {
      seed = Math.floor(parseNumberArg('--seed', argv[i + 1]));
      i += 1;
    } else if (arg.startsWith('--seed=')) {
      seed = Math.floor(parseNumberArg('--seed', arg.slice('--seed='.length)));
    } else if (arg === '--rounds') {
      maxRounds = Math.max(1, Math.floor(parseNumberArg('--rounds', argv[i + 1])));
      i += 1;
    } else if (arg.startsWith('--rounds=')) {
      maxRounds = Math.max(
        1,
        Math.floor(parseNumberArg('--rounds', arg.slice('--rounds='.length))),
      );
    } else if (arg === '--budget') {
      budgetUsd = Math.max(0, parseNumberArg('--budget', argv[i + 1]));
      i += 1;
    } else if (arg.startsWith('--budget=')) {
      budgetUsd = Math.max(0, parseNumberArg('--budget', arg.slice('--budget='.length)));
    } else if (arg === '--finalists') {
      finalistCount = Math.max(
        2,
        Math.floor(parseNumberArg('--finalists', argv[i + 1])),
      );
      i += 1;
    } else if (arg.startsWith('--finalists=')) {
      finalistCount = Math.max(
        2,
        Math.floor(parseNumberArg('--finalists', arg.slice('--finalists='.length))),
      );
    } else if (arg === '--cartridge') {
      const val = argv[i + 1];
      if (!val) {
        throw new Error('Missing value for --cartridge');
      }
      cartridgeId = val;
      i += 1;
    } else if (arg.startsWith('--cartridge=')) {
      cartridgeId = arg.slice('--cartridge='.length);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return {
    live,
    seed,
    maxRounds,
    budgetUsd,
    finalistCount,
    cartridgeId,
    json,
    help,
  };
}

function formatTally(
  tally: Record<string, number>,
  nameById: ReadonlyMap<string, string>,
): string {
  const entries = Object.entries(tally).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) {
    return '(no valid votes)';
  }
  return entries
    .map(([id, count]) => `${nameById.get(id) ?? id}: ${count}`)
    .join(', ');
}

function formatEventTranscript(
  finalState: ArenaState,
  usageSummary: ArenaUsageSummary,
  live: boolean,
): string {
  const cartridge = loadArenaCartridge(finalState.cartridgeId);
  const nameById = new Map(finalState.agents.map((a) => [a.id, a.name]));
  const lines: string[] = [];

  lines.push('================================================================');
  lines.push(
    `AGENT-STAGE · MODE A (${cartridge.title}) — ${live ? 'LIVE LLM' : 'MOCKBRAIN'}`,
  );
  lines.push(
    `Season: ${finalState.seasonId} | Seed: ${finalState.seed} | Cast: ${finalState.agents.length} | Finalists: ${finalState.finalistCount}`,
  );
  lines.push('================================================================');
  lines.push(`Opening: ${cartridge.flavor.hostIntro}`);

  // Group events by round
  const eventsByRound = new Map<number, EngineEvent[]>();
  for (const ev of finalState.events) {
    const list = eventsByRound.get(ev.round) ?? [];
    list.push(ev);
    eventsByRound.set(ev.round, list);
  }

  const sortedRounds = Array.from(eventsByRound.keys()).sort((a, b) => a - b);

  for (const round of sortedRounds) {
    const roundEvents = eventsByRound.get(round) ?? [];
    const finaleVote = roundEvents.find(
      (e) => e.kind === 'vote' && e.payload.isFinale === true,
    );
    const finaleWinner = roundEvents.find(
      (e) => e.kind === 'system' && e.payload.isFinale === true,
    );

    if (finaleVote || finaleWinner) {
      lines.push('');
      lines.push(`--- FINAL TRIBAL COUNCIL (${cartridge.flavor.roundLabel} ${round}) ---`);
      if (finaleVote) {
        const tally = (finaleVote.payload.tally ?? {}) as Record<string, number>;
        const speeches = (finaleVote.payload.speeches ?? []) as Array<{
          jurorId: string;
          finalistId: string;
          speech: string;
        }>;
        lines.push(`  Jury Tally: ${formatTally(tally, nameById)}`);
        if (finaleVote.payload.wasTieBreak === true) {
          lines.push('  Note: Jury tie broken deterministically.');
        }
        for (const s of speeches.slice(0, 3)) {
          lines.push(
            `  Juror ${nameById.get(s.jurorId) ?? s.jurorId} -> ${nameById.get(s.finalistId) ?? s.finalistId}: "${s.speech}"`,
          );
        }
      }
      if (finaleWinner) {
        lines.push(`  WINNER: ${String(finaleWinner.payload.summary ?? '')}`);
      }
      continue;
    }

    const slot1Events = roundEvents.filter((e) => e.slot === 1 && e.kind !== 'system');
    const slot2Events = roundEvents.filter((e) => e.slot === 2);
    const slot3Events = roundEvents.filter((e) => e.slot === 3);

    if (
      slot1Events.length === 0 &&
      slot2Events.length === 0 &&
      slot3Events.length === 0
    ) {
      continue;
    }

    lines.push('');
    lines.push(`--- ${cartridge.flavor.roundLabel} ${round} ---`);

    // Slot 1: Camp & Immunity
    const campEvent = slot1Events.find((e) => e.kind === 'narrative');
    if (campEvent) {
      const challengeTitle = String(campEvent.payload.challengeTitle ?? 'Immunity Challenge');
      const immuneName = String(
        campEvent.payload.immuneAgentName ??
          nameById.get(String(campEvent.payload.immuneAgentId ?? '')) ??
          'Unknown',
      );
      lines.push(
        `  [Slot 1 · ${cartridge.slotLabels[0]}] "${challengeTitle}" -> Immunity: ${immuneName}`,
      );
      if (typeof campEvent.payload.campSummary === 'string') {
        lines.push(`    Camp: ${campEvent.payload.campSummary}`);
      }
    }
    const clueEvent = slot1Events.find(
      (e) => e.kind === 'card' && e.payload.action === 'clue_found',
    );
    if (clueEvent) {
      lines.push(`    [Secret Clue] ${String(clueEvent.payload.summary ?? '')}`);
    }

    // Slot 2: Off-Screen Scramble
    const scrambleConvs = slot2Events.filter((e) => e.kind === 'scramble');
    const scrambleCutaways = slot2Events.filter((e) => e.kind === 'cutaway');
    if (slot2Events.length > 0) {
      lines.push(
        `  [Slot 2 · ${cartridge.slotLabels[1]}] ${scrambleConvs.length} off-screen beat(s), ${scrambleCutaways.length} cutaway(s)`,
      );
      if (scrambleConvs[0] && typeof scrambleConvs[0].payload.summary === 'string') {
        lines.push(`    Highlight (${scrambleConvs[0].zone}): ${scrambleConvs[0].payload.summary}`);
      }
      if (scrambleCutaways[0]) {
        const speaker =
          nameById.get(scrambleCutaways[0].actorId ?? '') ??
          scrambleCutaways[0].actorId ??
          'Castaway';
        lines.push(
          `    Cutaway (${speaker}): "${String(scrambleCutaways[0].payload.line ?? '')}"`,
        );
      }
    }

    // Slot 3: Tribal Council
    if (slot3Events.length > 0) {
      lines.push(`  [Slot 3 · ${cartridge.slotLabels[2]}]`);
      for (const cardEv of slot3Events.filter((e) => e.kind === 'card')) {
        lines.push(`    Card Play: ${String(cardEv.payload.summary ?? '')}`);
      }
      for (const voteEv of slot3Events.filter((e) => e.kind === 'vote')) {
        const label = voteEv.payload.isRevote === true ? 'Revote Tally' : 'Vote Tally';
        const tally = (voteEv.payload.tally ?? {}) as Record<string, number>;
        const nullified = (voteEv.payload.nullifiedVotesFor ?? {}) as Record<
          string,
          number
        >;
        const blocked = (voteEv.payload.blockedVoterIds ?? []) as string[];
        lines.push(`    ${label}: ${formatTally(tally, nameById)}`);
        const nullifiedEntries = Object.entries(nullified);
        if (nullifiedEntries.length > 0) {
          lines.push(
            `    Nullified by Idol: ${nullifiedEntries
              .map(([id, n]) => `${nameById.get(id) ?? id} (${n})`)
              .join(', ')}`,
          );
        }
        if (blocked.length > 0) {
          lines.push(
            `    Blocked Voter(s): ${blocked.map((id) => nameById.get(id) ?? id).join(', ')}`,
          );
        }
        if (voteEv.payload.status === 'tie_revote') {
          const tied = (voteEv.payload.tiedIds ?? []) as string[];
          lines.push(
            `    Tie detected between: ${tied.map((id) => nameById.get(id) ?? id).join(', ')} -> Revote!`,
          );
        } else if (voteEv.payload.status === 'deadlock_resolved') {
          lines.push(
            `    Deadlock resolved via: ${String(voteEv.payload.deadlockMethod ?? finalState.voteRules.deadlock)}`,
          );
        } else if (voteEv.payload.status === 'no_elimination') {
          lines.push('    Result: All votes nullified — no elimination this round.');
        }
      }
      for (const elimEv of slot3Events.filter((e) => e.kind === 'elimination')) {
        lines.push(`    Eliminated: ${String(elimEv.payload.summary ?? '')}`);
      }
    }
  }

  // Final Cost & Token Summary
  lines.push('');
  lines.push('================================================================');
  lines.push('SEASON SUMMARY & LLM COST LEDGER');
  lines.push('================================================================');
  const winnerName = finalState.winnerId
    ? (nameById.get(finalState.winnerId) ?? finalState.winnerId)
    : '(incomplete)';
  lines.push(`Status: ${finalState.status} | Winner: ${winnerName}`);
  lines.push(
    `Total LLM Calls: ${usageSummary.calls} (fallbacks: ${usageSummary.fallbackCalls})`,
  );
  lines.push(
    `Tokens: ${usageSummary.inputTokens} in / ${usageSummary.outputTokens} out (${usageSummary.inputTokens + usageSummary.outputTokens} total)`,
  );
  lines.push(`Spent USD: $${usageSummary.spentUsd.toFixed(6)}`);
  lines.push(
    `Max Notebook Token Estimate: ${usageSummary.maxNotebookTokens} / 250`,
  );
  lines.push('Provider Breakdown:');
  const providers = Object.values(usageSummary.byProvider);
  if (providers.length === 0) {
    lines.push('  - (none)');
  } else {
    for (const p of providers) {
      lines.push(
        `  - ${p.provider}: ${p.calls} call(s), ${p.inputTokens} in / ${p.outputTokens} out, $${p.costUsd.toFixed(6)}`,
      );
    }
  }

  return lines.join('\n');
}

export async function runCli(argv: readonly string[]): Promise<number> {
  const args = parseCliArgs(argv);
  if (args.help) {
    console.log(USAGE_TEXT);
    return 0;
  }

  const router = args.live
    ? createDefaultLLMRouter({ seasonBudgetUsd: args.budgetUsd })
    : createLLMRouter({
        adapters: [createMockBrain()],
        seasonBudgetUsd: args.budgetUsd,
      });

  const { finalState, usageSummary } = await runArenaSeason({
    cartridgeId: args.cartridgeId,
    seed: args.seed,
    maxRounds: args.maxRounds,
    budgetUsd: args.budgetUsd,
    finalistCount: args.finalistCount,
    router,
    forceMock: !args.live,
  });

  if (args.json) {
    const eliminationOrder = finalState.agents
      .filter((a) => a.eliminatedRound !== null)
      .sort((a, b) => (a.eliminatedRound ?? 0) - (b.eliminatedRound ?? 0))
      .map((a) => ({
        id: a.id,
        name: a.name,
        status: a.status,
        eliminatedRound: a.eliminatedRound,
      }));

    const winnerName = finalState.winnerId
      ? (finalState.agents.find((a) => a.id === finalState.winnerId)?.name ??
        finalState.winnerId)
      : null;

    console.log(
      JSON.stringify(
        {
          seasonId: finalState.seasonId,
          cartridgeId: finalState.cartridgeId,
          mode: finalState.mode,
          providerMode: args.live ? 'live' : 'mock',
          seed: finalState.seed,
          status: finalState.status,
          roundsCompleted: finalState.round,
          winnerId: finalState.winnerId,
          winnerName,
          eliminationOrder,
          usageSummary,
          eventCount: finalState.events.length,
        },
        null,
        2,
      ),
    );
    return 0;
  }

  console.log(formatEventTranscript(finalState, usageSummary, args.live));
  return 0;
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`Error: ${message}`);
      console.error(USAGE_TEXT);
      process.exitCode = 1;
    });
}
