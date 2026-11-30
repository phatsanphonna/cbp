import { expect, test } from 'bun:test';
import {
  checkAgentTrust,
  finishTrustCheck,
  pendingTrustCheck,
  startAgentTrust,
  takeTrustResult,
} from './deployment-trust-check.js';

test('trust results belong to the requested host and the current dry run', async () => {
  const target = { hostId: 'host', endpoint: 'test:443', engine: 'Nginx', fullchain: 'chain' };
  const result = checkAgentTrust(target);
  const { checkId } = pendingTrustCheck(target.hostId)!;
  expect(pendingTrustCheck(target.hostId)).toEqual({
    checkId, endpoint: target.endpoint, engine: target.engine, fullchain: target.fullchain,
  });
  expect(await checkAgentTrust(target)).toContain('Another dry run');
  expect(finishTrustCheck('other', checkId, null)).toBe(false);
  expect(finishTrustCheck(target.hostId, 'stale', null)).toBe(false);
  const error = 'x509: certificate signed by unknown authority';
  expect(finishTrustCheck(target.hostId, checkId, error)).toBe(true);
  expect(await result).toBe(error);
  expect(pendingTrustCheck(target.hostId)).toBeUndefined();
  const retry = checkAgentTrust(target);
  expect(finishTrustCheck(target.hostId, checkId, null)).toBe(false);
  expect(finishTrustCheck(target.hostId, pendingTrustCheck(target.hostId)!.checkId, null)).toBe(true);
  expect(await retry).toBeNull();
});

test('streamed trust results go only to the user who started them, once', async () => {
  const target = { hostId: 'stream-host', endpoint: 'test:443', engine: 'Nginx', fullchain: 'chain' };
  const id = startAgentTrust('alice', target);
  expect(takeTrustResult('bob', id)).toBeUndefined();
  finishTrustCheck(target.hostId, pendingTrustCheck(target.hostId)!.checkId, 'bad chain');
  expect(await takeTrustResult('alice', id)).toBe('bad chain');
  expect(takeTrustResult('alice', id)).toBeUndefined();
});
