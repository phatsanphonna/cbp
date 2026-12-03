import { isIP } from 'node:net';
import { connect } from 'node:tls';
import {
  listAnsibleEndpoints,
  listMonitoredEndpoints,
  recordAnsibleCheck,
  recordEndpointCheck,
  type EndpointCheck,
} from '@cbp/database/monitored-endpoints';
import type { getDatabase } from './database.js';

// Reads the certificate an endpoint serves, trusted or not. Errors stay generic so the
// page does not reveal more about internal ports than "reachable over TLS or not".
export function checkEndpoint(
  endpoint: string,
  serverName?: string | null,
  timeoutMs = 10_000,
): Promise<EndpointCheck> {
  const host = endpointHost(endpoint);
  const port = Number(endpoint.slice(endpoint.lastIndexOf(':') + 1));
  return new Promise((resolve) => {
    let settled = false;
    const socket = connect({
      host,
      port,
      // Also the name the certificate is checked against.
      servername: serverName || (isIP(host) ? undefined : host),
      rejectUnauthorized: false,
    });
    const finish = (result: EndpointCheck) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ error: 'Timed out' }), timeoutMs);
    // Stays attached after finish, so a late socket error cannot crash the process.
    socket.on('error', () => finish({ error: 'Could not connect over TLS' }));
    socket.once('secureConnect', () => {
      const certificate = socket.getPeerCertificate();
      const validUntil = new Date(certificate.valid_to);
      if (!certificate.valid_to || Number.isNaN(validUntil.getTime()))
        return finish({ error: 'No certificate presented' });
      const firstName = certificate.subjectaltname?.split(', ')[0]?.replace(/^[^:]+:/, '');
      // A repeated attribute arrives as an array.
      const one = (value?: string | string[]) => [value ?? []].flat()[0];
      finish({
        subject: firstName || one(certificate.subject?.CN) || '',
        issuer: one(certificate.issuer?.O) || one(certificate.issuer?.CN) || '',
        validUntil,
        fingerprint: certificate.fingerprint256.replaceAll(':', '').toLowerCase(),
        error: socket.authorized ? null : `Untrusted: ${socket.authorizationError}`,
      });
    });
  });
}

const endpointHost = (endpoint: string) =>
  endpoint.slice(0, endpoint.lastIndexOf(':')).replace(/^\[(.*)\]$/, '$1');

// shortcut: only literal loopback names are skipped; probe from the target if host-local names are needed.
export const isLoopbackEndpoint = (endpoint: string) =>
  /^(localhost|::1|127(\.\d+){3})$/.test(endpointHost(endpoint));

export async function checkAnsibleEndpoint(
  db: ReturnType<typeof getDatabase>,
  target: Awaited<ReturnType<typeof listAnsibleEndpoints>>[number],
) {
  // From the web server a loopback address is the web server itself, not the Ansible host.
  if (isLoopbackEndpoint(target.endpoint)) return;
  // An IP sends no SNI, so Nginx could answer with another site's certificate and look drifted.
  const host = endpointHost(target.endpoint);
  const serverName = isIP(host) && !target.domain.startsWith('*.') ? target.domain : null;
  await recordAnsibleCheck(db, target, await checkEndpoint(target.endpoint, serverName));
}

// shortcut: checks endpoints one at a time; add a concurrency limit if the list grows past a few hundred.
export async function checkMonitoredEndpoints(db: ReturnType<typeof getDatabase>) {
  for (const { id, endpoint, serverName } of await listMonitoredEndpoints(db)) {
    await recordEndpointCheck(db, id, await checkEndpoint(endpoint, serverName));
  }
  for (const target of await listAnsibleEndpoints(db)) await checkAnsibleEndpoint(db, target);
}
