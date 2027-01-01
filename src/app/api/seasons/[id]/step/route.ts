import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError, readJsonBody } from '@/server/http';
import { stepSeason } from '@/server/season-service';

const StepSeasonBodySchema = z
  .object({
    forceMock: z.boolean().optional(),
    count: z.union([z.literal(1), z.literal(3)]).optional(),
  })
  .strict();

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    const raw = await readJsonBody(request, { allowEmpty: true });
    const parsed = StepSeasonBodySchema.parse(raw);
    const result = await stepSeason(id, parsed);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
