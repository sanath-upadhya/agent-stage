import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError, readJsonBody } from '@/server/http';
import { createSeason, listSeasons } from '@/server/season-service';

const CreateSeasonBodySchema = z
  .object({
    mode: z.literal('A').optional(),
    cartridgeId: z.string().min(1).max(128).optional(),
    seed: z.number().int().finite().optional(),
    budgetUsd: z.number().finite().positive().max(100).optional(),
    forceMock: z.boolean().optional(),
  })
  .strict();

export function GET() {
  try {
    const seasons = listSeasons();
    return NextResponse.json({ seasons }, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const raw = await readJsonBody(request, { allowEmpty: true });
    const parsed = CreateSeasonBodySchema.parse(raw);
    const snapshot = createSeason(parsed);
    return NextResponse.json(snapshot, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
