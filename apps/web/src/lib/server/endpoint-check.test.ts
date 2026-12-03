import { expect, test } from 'bun:test';
import { X509Certificate } from 'node:crypto';
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import { createServer } from 'node:tls';
import { ansibleProbe, checkEndpoint, serverHostname } from './endpoint-check.js';
import { generateSelfSignedCertificate } from './self-signed-certificate.js';

test('finds the reported hostname for an address', () => {
  const host = { name: '10.0.0.5', lastPingAddress: null, hostname: 'node-1', fqdn: null };
  expect(serverHostname('10.0.0.5', [host])).toBe('node-1');
  expect(serverHostname('10.0.0.6', [host])).toBe('');
  expect(serverHostname('10.0.0.5', [{ ...host, hostname: null }])).toBe('');
  const other = { ...host, name: 'other', lastPingAddress: '10.0.0.5', hostname: 'node-2' };
  expect(serverHostname('10.0.0.5', [host, other])).toBe('');
});

test('probes the Ansible host itself under the endpoint name', () => {
  expect(ansibleProbe('10.0.0.5', 'web.example.com:8084', '*.example.com')).toEqual({
    address: '10.0.0.5:8084',
    serverName: 'web.example.com',
  });
  expect(ansibleProbe('2001:db8::1', '127.0.0.1:443', 'web.example.com')).toEqual({
    address: '[2001:db8::1]:443',
    serverName: 'web.example.com',
  });
  expect(ansibleProbe('not an address', 'localhost:443', '*.example.com')).toEqual({
    address: 'localhost:443',
    serverName: null,
  });
});

test('reads the served certificate and reports that it is untrusted', async () => {
  const issued = await generateSelfSignedCertificate(['localhost']);
  const server = createServer({
    cert: issued.metadata.fullchain,
    key: issued.privateKey,
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    const { port } = server.address() as AddressInfo;
    const result = await checkEndpoint(`127.0.0.1:${port}`);
    expect('validUntil' in result && result.validUntil.getTime()).toBe(
      issued.metadata.validUntil.getTime() - (issued.metadata.validUntil.getTime() % 1000),
    );
    expect(result.error).toStartWith('Untrusted: ');
    // Same form as the agent reports, so Ansible deployments compare against it.
    expect('fingerprint' in result && result.fingerprint).toBe(
      new X509Certificate(issued.metadata.fullchain).fingerprint256
        .replaceAll(':', '')
        .toLowerCase(),
    );
  } finally {
    server.close();
  }
});

test('connects to an IP while presenting the configured server name', async () => {
  const issued = await generateSelfSignedCertificate(['node.example.com']);
  const seen: string[] = [];
  const server = createServer({
    cert: issued.metadata.fullchain,
    key: issued.privateKey,
    // Runs during the handshake, before the client can hang up.
    SNICallback: (name, done) => {
      seen.push(name);
      done(null);
    },
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    const { port } = server.address() as AddressInfo;
    expect(await checkEndpoint(`127.0.0.1:${port}`, 'node.example.com')).toMatchObject({
      subject: 'node.example.com',
    });
    expect(seen).toEqual(['node.example.com']);
  } finally {
    server.close();
  }
});

test('reports a generic error for a closed port or a non-TLS service', async () => {
  const plain = createNetServer((socket) => socket.end('HTTP/1.0 400 Bad Request\r\n\r\n'));
  await new Promise<void>((done) => plain.listen(0, '127.0.0.1', done));
  const { port } = plain.address() as AddressInfo;
  try {
    expect(await checkEndpoint(`127.0.0.1:${port}`, null, 2000)).toEqual({
      error: 'Could not connect over TLS',
    });
  } finally {
    plain.close();
  }
  await new Promise((done) => setTimeout(done, 50));
  expect(await checkEndpoint(`127.0.0.1:${port}`, null, 2000)).toEqual({
    error: 'Could not connect over TLS',
  });
});
