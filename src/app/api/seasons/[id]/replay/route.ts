import { NextResponse } from 'next/server';
import { z } from 'zod';
import { VisibilityZoneSchema } from '@/engine/types';
import { handleApiError } from '@/server/http';
import { getSeasonReplay } from '@/server/season-service';

const ReplayQuerySchema = z.object({
  zone: VisibilityZoneSchema.optional(),
  round: z.coerce.number().int().nonnegative().optional(),
  afterSeq: z.coerce.number().int().nonnegative().optional(),
});

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    const url = new URL(request.url);
    const zoneRaw = url.searchParams.get('zone');
    const roundRaw = url.searchParams.get('round');
    const afterSeqRaw = url.searchParams.get('afterSeq');

    const query = ReplayQuerySchema.parse({
      zone: zoneRaw !== null ? zoneRaw : undefined,
      round: roundRaw !== null ? roundRaw : undefined,
      afterSeq: afterSeqRaw !== null ? afterSeqRaw : undefined,
    });

    const result = getSeasonReplay(id, query);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
