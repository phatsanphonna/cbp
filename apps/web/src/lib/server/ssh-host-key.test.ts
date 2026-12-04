import { expect, test } from 'bun:test';
import { parseSshHostKey } from './ssh-host-key.js';

test('accepts a single OpenSSH public host key and discards its comment', () => {
  const blob = Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from('ssh-ed25519'),
    Buffer.from([0, 0, 0, 32]), Buffer.alloc(32, 1)]);
  const key = 'ssh-ed25519 ' + blob.toString('base64');
  expect(parseSshHostKey(key + ' root@host')).toBe(key);
  expect(parseSshHostKey(key + '\n' + key)).toBeNull();
  expect(parseSshHostKey(key.replace('ssh-ed25519', 'ssh-rsa'))).toBeNull();
  expect(parseSshHostKey('ssh-ed25519 ' + blob.subarray(0, -1).toString('base64'))).toBeNull();
  expect(parseSshHostKey('-----BEGIN OPENSSH PRIVATE KEY-----')).toBeNull();
});
