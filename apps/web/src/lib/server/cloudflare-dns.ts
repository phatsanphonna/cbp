const api = 'https://api.cloudflare.com/client/v4';

type CloudflareReply<T> = { success: boolean; result: T; errors?: { message: string }[] };

async function call<T>(token: string, path: string, init: RequestInit = {}) {
  const response = await fetch(api + path, {
    ...init,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  const reply = (await response.json()) as CloudflareReply<T>;
  if (!reply.success)
    throw new Error(`Cloudflare: ${reply.errors?.[0]?.message ?? `HTTP ${response.status}`}`);
  return reply.result;
}

async function findZone(token: string, hostname: string) {
  const labels = hostname.split('.');
  for (let start = 0; start < labels.length - 1; start++) {
    const name = encodeURIComponent(labels.slice(start).join('.'));
    const [zone] = await call<{ id: string }[]>(token, `/zones?name=${name}`);
    if (zone) return zone.id;
  }
  throw new Error(`Cloudflare: the API token has no zone for ${hostname}`);
}

/** Publishes a TXT record and returns a function that deletes it. */
export async function createTxtRecord(token: string, name: string, content: string) {
  const zone = await findZone(token, name);
  const { id } = await call<{ id: string }>(token, `/zones/${zone}/dns_records`, {
    method: 'POST',
    body: JSON.stringify({ type: 'TXT', name, content: `"${content}"`, ttl: 60 }),
  });
  return () => call(token, `/zones/${zone}/dns_records/${id}`, { method: 'DELETE' });
}
