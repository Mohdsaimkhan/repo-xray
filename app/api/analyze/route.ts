import { analyze } from '@/lib/analyze';
import { loadExample } from '@/lib/cache';
import { parseRepoInput } from '@/lib/github';
import { allow } from '@/lib/ratelimit';
import { type StreamEvent, UserError } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Streams NDJSON: progress events, then the result (or an error). */
export async function POST(req: Request) {
  const { repo, fresh } = (await req.json().catch(() => ({}))) as { repo?: string; fresh?: boolean };
  const enc = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: StreamEvent) => controller.enqueue(enc.encode(JSON.stringify(e) + '\n'));
      try {
        const ref = parseRepoInput(repo ?? '');
        const example = !fresh && !ref.ref ? await loadExample(ref.owner, ref.name) : null;
        if (example) {
          send({ type: 'result', data: example });
          return controller.close();
        }
        const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
        if (!allow(ip)) throw new UserError('Rate limit reached (8 new analyses per hour). Try one of the examples, or run Repo X-Ray locally.');
        const data = await analyze(repo!, send);
        send({ type: 'result', data });
      } catch (e) {
        console.error(e);
        send({ type: 'error', message: e instanceof Error ? e.message : String(e) });
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' },
  });
}
