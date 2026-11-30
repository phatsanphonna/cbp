import { error } from '@sveltejs/kit';
import { hasPermission } from '#lib/server/access-control.js';
import { takeTrustResult } from '#lib/server/deployment-trust-check.js';
import type { RequestHandler } from './$types';

const encoder = new TextEncoder();

// Streams each dry-run trust result as its agent reports, then closes.
export const GET: RequestHandler = ({ url, locals }) => {
  const user = locals.user;
  if (!user || !hasPermission(user, 'deployments.manage'))
    error(403, 'Deployment management permission is required.');
  const ids = url.searchParams.getAll('id').slice(0, 50);
  let open = true;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      await Promise.all(
        ids.map(async (id) => {
          const result = takeTrustResult(user.id, id);
          const trustError = result
            ? await result
            : 'Trust result expired. Run the dry run again.';
          if (open)
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ id, trustError })}\n\n`));
        }),
      );
      if (open) controller.close();
    },
    cancel() {
      open = false;
    },
  });
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store, no-transform',
      'x-accel-buffering': 'no',
    },
  });
};
