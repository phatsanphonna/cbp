import { expect, test } from 'bun:test';
import { SubjectAlternativeNameExtension, X509CertificateGenerator } from '@peculiar/x509';
import { acmeNames, letsEncryptNames, readIssuanceNames, requiresDnsChallenge } from './renewal-names.js';

test('ACME renewal only accepts certificates from the configured issuer', async () => {
  const issuedBy = async (name: string) => {
    const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify',
    ]);
    const certificate = await X509CertificateGenerator.createSelfSigned({
      name,
      keys,
      signingAlgorithm: { name: 'ECDSA', hash: 'SHA-256' },
      extensions: [new SubjectAlternativeNameExtension([{ type: 'dns', value: 'example.com' }])],
    });
    return certificate.toString('pem');
  };
  const production = await issuedBy("C=US, O=Let's Encrypt, CN=E6");
  const pebble = await issuedBy('CN=Pebble Intermediate CA 1a2b3c');

  expect(letsEncryptNames('example.com', production)).toEqual(['example.com']);
  expect(letsEncryptNames('example.com', pebble)).toBeNull();
  expect(letsEncryptNames('example.com', pebble, 'Pebble')).toEqual(['example.com']);
});

test('ACME preserves every DNS name in a multi-name certificate', () => {
  expect(acmeNames('WWW.example.com', ['api.example.com', 'www.example.com'])).toEqual([
    'api.example.com',
    'www.example.com',
  ]);
  expect(acmeNames('*.example.in.th', ['*.example.in.th', 'example.in.th'])).toEqual([
    '*.example.in.th',
    'example.in.th',
  ]);
});

test('ACME renewal rejects a certificate if it cannot renew every identifier', () => {
  for (const unsupported of [
    '*.com',
    '*.*.example.com',
    'a.*.example.com',
    '*a.example.com',
    '192.0.2.1',
    '2001:db8::1',
    'localhost',
    'bad_name.example.com',
  ]) {
    expect(acmeNames('www.example.com', ['www.example.com', unsupported])).toBeNull();
  }
  expect(acmeNames('www.example.com', ['api.example.com'])).toBeNull();
});

test('issuance keeps the first hostname as the primary and requests distinct names', () => {
  expect(readIssuanceNames(' WWW.example.com\r\n\r\nexample.com\nwww.example.com ')).toEqual({
    domain: 'www.example.com',
    names: ['example.com', 'www.example.com'],
  });
});

test('issuance rejects invalid and oversized hostname lists', () => {
  for (const value of [
    null,
    new File(['example.com'], 'hosts.txt'),
    '',
    'example.com\n*.com',
    'https://example.com',
    'example.com\n192.0.2.1',
    Array.from({ length: 101 }, (_, i) => i + '.example.com').join('\n'),
  ]) {
    expect(readIssuanceNames(value)).toBeNull();
  }
});

test('DNS approval applies to the whole order when any name is a wildcard', () => {
  expect(requiresDnsChallenge(['example.test', '*.other.test'])).toBe(true);
  expect(requiresDnsChallenge(['example.test', 'other.test'])).toBe(false);
});
