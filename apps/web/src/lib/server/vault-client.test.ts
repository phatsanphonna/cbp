import { expect, test } from 'bun:test';
import { generateSelfSignedCertificate } from './self-signed-certificate.js';
import { createVaultClient } from './vault-client.js';

test('Vault rejects bridge HTTP and checks the configured TLS trust anchor', async () => {
  expect(() => createVaultClient('http://vault:8200', 'test')).toThrow();
  const { metadata, privateKey } = await generateSelfSignedCertificate(['127.0.0.1']);
  let stored: unknown;
  let requests = 0;
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    tls: { cert: metadata.fullchain, key: privateKey },
    async fetch(request) {
      requests++;
      if (request.headers.get('x-vault-token') !== 'test') return new Response(null, { status: 403 });
      if (request.method === 'POST') stored = await request.json();
      return Response.json(stored);
    },
  });
  try {
    const address = server.url.origin;
    const client = createVaultClient(address, 'test', Buffer.from(metadata.fullchain));
    await client.write('cbp/data/test', { data: { value: 'disposable' } });
    expect(await client.read('cbp/data/test')).toEqual({ data: { value: 'disposable' } });
    await expect(createVaultClient(address, 'test').read('cbp/data/test')).rejects.toThrow();
    expect(requests).toBe(2);
  } finally {
    await server.stop(true);
  }
});
