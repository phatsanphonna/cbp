import { expect, test } from 'bun:test';
import type { openDatabase } from './index.js';
import { recordAnsibleCheck } from './monitored-endpoints.js';

test('maps an Ansible probe to a listener status', () => {
  let saved: Record<string, unknown> = {};
  const db = {
    update: () => ({
      set: (values: Record<string, unknown>) => {
        saved = values;
        return { where: () => undefined };
      },
    }),
  } as unknown as ReturnType<typeof openDatabase>;
  const target = {
    id: 'id',
    endpoint: 'web.example.com:443',
    expectedFingerprint: 'AB:CD',
    domain: 'web.example.com',
    hostName: '10.0.0.5',
  };
  const served = { subject: '', issuer: '', validUntil: new Date(), error: 'Untrusted: test' };
  const status = (check: Parameters<typeof recordAnsibleCheck>[2]) => {
    recordAnsibleCheck(db, target, check, '10.0.0.5:443');
    return saved.listenerStatus;
  };

  expect(status({ ...served, fingerprint: 'abcd' })).toBe('ready');
  expect(status({ ...served, fingerprint: 'ffff' })).toBe('drifted');
  expect(status({ error: 'No certificate presented' })).toBe('tls-error');
  expect(status({ error: 'Timed out' })).toBe('unreachable');
});
