import { describe, expect, it } from 'vitest';
import {
  PUBLIC_AUDIENCE,
  SPECTATOR_AUDIENCE,
  type EngineEvent,
} from './types';
import {
  canAgentViewEvent,
  filterEventsForAgent,
  filterEventsForSpectator,
  normalizeAudience,
} from './zones';

function makeEvent(overrides: Partial<EngineEvent>): EngineEvent {
  return {
    round: 1,
    slot: 1,
    kind: 'narrative',
    zone: 'public',
    actorId: 'a1',
    audienceIds: [PUBLIC_AUDIENCE],
    payload: { text: 'camp chatter' },
    ...overrides,
  };
}

describe('zones visibility gating', () => {
  const publicEvent = makeEvent({
    seq: 1,
    zone: 'public',
    actorId: 'a1',
    audienceIds: [PUBLIC_AUDIENCE],
  });

  const witnessedEvent = makeEvent({
    seq: 2,
    kind: 'scramble',
    zone: 'witnessed',
    actorId: 'a1',
    audienceIds: ['a1', 'a2'],
  });

  const secretEvent = makeEvent({
    seq: 3,
    kind: 'cutaway',
    zone: 'secret',
    actorId: 'a1',
    audienceIds: ['a1', SPECTATOR_AUDIENCE],
  });

  const spectatorOnlySecret = makeEvent({
    seq: 4,
    kind: 'system',
    zone: 'secret',
    actorId: null,
    audienceIds: [SPECTATOR_AUDIENCE],
  });

  const wildcardPoisonedSecret = makeEvent({
    seq: 5,
    kind: 'card',
    zone: 'secret',
    actorId: 'a1',
    audienceIds: ['a1', PUBLIC_AUDIENCE, SPECTATOR_AUDIENCE],
  });

  const allEvents = [
    publicEvent,
    witnessedEvent,
    secretEvent,
    spectatorOnlySecret,
    wildcardPoisonedSecret,
  ];

  it('enforces zero secret or witnessed leakage across agents', () => {
    // Actor a1 sees public, witnessed (actor), secret (actor), and poisoned secret (actor), NOT spectatorOnlySecret
    expect(filterEventsForAgent(allEvents, 'a1').map((e) => e.seq)).toEqual([
      1, 2, 3, 5,
    ]);

    // Observer a2 sees public + witnessed (in audienceIds), NEVER a1's secrets
    expect(filterEventsForAgent(allEvents, 'a2').map((e) => e.seq)).toEqual([
      1, 2,
    ]);

    // Outsider a3 sees ONLY public events
    expect(filterEventsForAgent(allEvents, 'a3').map((e) => e.seq)).toEqual([
      1,
    ]);
  });

  it('never grants access to reserved tokens (__spectator__, *) or empty agentId', () => {
    expect(canAgentViewEvent(secretEvent, SPECTATOR_AUDIENCE)).toBe(false);
    expect(canAgentViewEvent(spectatorOnlySecret, SPECTATOR_AUDIENCE)).toBe(
      false,
    );
    expect(canAgentViewEvent(wildcardPoisonedSecret, PUBLIC_AUDIENCE)).toBe(
      false,
    );
    expect(canAgentViewEvent(publicEvent, SPECTATOR_AUDIENCE)).toBe(false);
    expect(canAgentViewEvent(publicEvent, '')).toBe(false);
    expect(canAgentViewEvent(publicEvent, '   ')).toBe(false);
  });

  it('supports spectator view with optional single or multi-zone filtering', () => {
    expect(filterEventsForSpectator(allEvents).map((e) => e.seq)).toEqual([
      1, 2, 3, 4, 5,
    ]);
    expect(
      filterEventsForSpectator(allEvents, 'secret').map((e) => e.seq),
    ).toEqual([3, 4, 5]);
    expect(
      filterEventsForSpectator(allEvents, ['public', 'witnessed']).map(
        (e) => e.seq,
      ),
    ).toEqual([1, 2]);
  });

  it('normalizes audiences and guards invalid zone/audience combos', () => {
    expect(normalizeAudience('public', 'a1', ['a2'])).toEqual([
      PUBLIC_AUDIENCE,
    ]);
    expect(normalizeAudience('public', null, [])).toEqual([PUBLIC_AUDIENCE]);

    // Empty observer list stays scoped to actor
    expect(normalizeAudience('witnessed', 'a1', [])).toEqual(['a1']);
    expect(normalizeAudience('secret', 'a1', [])).toEqual(['a1']);

    // Deduplicates and omits spectator marker from agent audience
    expect(
      normalizeAudience('witnessed', 'a1', [
        'a2',
        'a1',
        'a2',
        SPECTATOR_AUDIENCE,
      ]),
    ).toEqual(['a1', 'a2']);

    // Allows observer-only witnessed/secret when actorId is null
    expect(normalizeAudience('witnessed', null, ['a2', 'a3'])).toEqual([
      'a2',
      'a3',
    ]);

    // Rejects empty actor + empty observers for non-public zones
    expect(() => normalizeAudience('witnessed', null, [])).toThrow();
    expect(() => normalizeAudience('secret', null, [])).toThrow();
    expect(() =>
      normalizeAudience('secret', null, [SPECTATOR_AUDIENCE]),
    ).toThrow();

    // Rejects wildcard in non-public zones and reserved actorId
    expect(() =>
      normalizeAudience('witnessed', 'a1', [PUBLIC_AUDIENCE]),
    ).toThrow();
    expect(() =>
      normalizeAudience('secret', 'a1', [PUBLIC_AUDIENCE]),
    ).toThrow();
    expect(() => normalizeAudience('secret', SPECTATOR_AUDIENCE, [])).toThrow();
    expect(() => normalizeAudience('witnessed', PUBLIC_AUDIENCE, [])).toThrow();
  });
});
