import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError, readJsonBody } from '@/server/http';
import {
  getSeasonSnapshot,
  updateSeason,
} from '@/server/season-service';

const UpdateSeasonBodySchema = z
  .object({
    budgetUsd: z.number().finite().positive().max(100).optional(),
    status: z.enum(['paused', 'running']).optional(),
  })
  .strict()
  .refine(
    (value) => value.budgetUsd !== undefined || value.status !== undefined,
    { message: 'At least one of budgetUsd or status must be provided.' },
  );

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(_request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    const snapshot = getSeasonSnapshot(id);
    return NextResponse.json(snapshot, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    const raw = await readJsonBody(request);
    const parsed = UpdateSeasonBodySchema.parse(raw);
    const season = updateSeason(id, parsed);
    return NextResponse.json({ season }, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
