import { afterEach, expect, test } from 'bun:test';
import { createTxtRecord } from './cloudflare-dns.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function mockCloudflare(zoneName: string) {
  const requests: string[] = [];
  globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const path = url.pathname.replace('/client/v4', '') + url.search;
    requests.push(`${init.method ?? 'GET'} ${path} ${init.body ?? ''}`.trim());
    const result = path.startsWith('/zones?')
      ? url.searchParams.get('name') === zoneName
        ? [{ id: 'zone1' }]
        : []
      : { id: 'record1' };
    return Response.json({ success: true, result });
  }) as typeof fetch;
  return requests;
}

test('creates the TXT record in the closest zone and deletes the same record', async () => {
  const requests = mockCloudflare('example.in.th');
  const remove = await createTxtRecord('token', '_acme-challenge.example.in.th', 'digest');
  await remove();
  expect(requests).toEqual([
    'GET /zones?name=_acme-challenge.example.in.th',
    'GET /zones?name=example.in.th',
    'POST /zones/zone1/dns_records {"type":"TXT","name":"_acme-challenge.example.in.th","content":"\\"digest\\"","ttl":60}',
    'DELETE /zones/zone1/dns_records/record1',
  ]);
});

test('never looks up a bare top-level domain and reports a missing zone', async () => {
  const requests = mockCloudflare('other.com');
  await expect(createTxtRecord('token', '_acme-challenge.example.com', 'd')).rejects.toThrow(
    'no zone',
  );
  expect(requests).not.toContain('GET /zones?name=com');
});

test('surfaces the Cloudflare error message', async () => {
  globalThis.fetch = (async () =>
    Response.json(
      { success: false, errors: [{ message: 'Invalid access token' }] },
      { status: 403 },
    )) as unknown as typeof fetch;
  await expect(createTxtRecord('bad', '_acme-challenge.example.com', 'd')).rejects.toThrow(
    'Cloudflare: Invalid access token',
  );
});
