import { z } from 'zod';
import { handleApiError } from '@/server/http';
import {
  getSeasonReplay,
  getSeasonSnapshot,
  subscribeToSeason,
  type SeasonStreamEvent,
} from '@/server/season-service';

const HEARTBEAT_INTERVAL_MS = 15_000;

const StreamQuerySchema = z.object({
  afterSeq: z.coerce.number().int().nonnegative().optional(),
});

type RouteContext = {
  params: Promise<{ id: string }>;
};

function formatSseMessage(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    const url = new URL(request.url);
    const afterSeqRaw = url.searchParams.get('afterSeq');
    const query = StreamQuerySchema.parse({
      afterSeq: afterSeqRaw !== null ? afterSeqRaw : undefined,
    });

    // Fail fast with 404 before upgrading to an SSE stream.
    const initialSnapshot = getSeasonSnapshot(id);
    const replayEvents =
      query.afterSeq !== undefined
        ? getSeasonReplay(id, { afterSeq: query.afterSeq }).events
        : [];

    const encoder = new TextEncoder();
    let cleanup: (() => void) | null = null;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;

        const safeClose = () => {
          if (closed) return;
          closed = true;
          if (cleanup) {
            const fn = cleanup;
            cleanup = null;
            fn();
          }
          try {
            controller.close();
          } catch {
            // Stream may already be closed by consumer abort.
          }
        };

        const safeEnqueue = (chunk: string) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            safeClose();
          }
        };

        // 1. Initial snapshot event
        safeEnqueue(
          formatSseMessage('snapshot', {
            type: 'snapshot',
            season: initialSnapshot.season,
            snapshot: initialSnapshot,
          } satisfies SeasonStreamEvent),
        );

        // 2. Optional replay delta when ?afterSeq=N is specified
        if (replayEvents.length > 0) {
          safeEnqueue(
            formatSseMessage('replay', {
              type: 'replay',
              seasonId: id,
              afterSeq: query.afterSeq,
              events: replayEvents,
            }),
          );
        }

        // 3. Subscribe to live updates
        const unsubscribe = subscribeToSeason(id, (streamEvent) => {
          safeEnqueue(formatSseMessage(streamEvent.type, streamEvent));
        });

        // 4. Periodic heartbeat comment to keep proxies alive
        const heartbeat = setInterval(() => {
          safeEnqueue(': heartbeat\n\n');
        }, HEARTBEAT_INTERVAL_MS);

        const onAbort = () => {
          safeClose();
        };

        cleanup = () => {
          clearInterval(heartbeat);
          unsubscribe();
          request.signal.removeEventListener('abort', onAbort);
        };

        if (request.signal.aborted) {
          safeClose();
          return;
        }
        request.signal.addEventListener('abort', onAbort, { once: true });
      },
      cancel() {
        if (cleanup) {
          const fn = cleanup;
          cleanup = null;
          fn();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
