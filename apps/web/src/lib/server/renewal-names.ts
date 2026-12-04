import { X509Certificate } from 'node:crypto';
import { isIP } from 'node:net';

const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function requiresDnsChallenge(names: string[]) {
  return names.some((name) => name.startsWith('*.'));
}

export function acmeNames(domain: string, sans: string[]) {
  const names = [...new Set((sans.length ? sans : [domain]).map((name) => name.toLowerCase()))];
  return names.includes(domain.toLowerCase()) &&
    names.every(
      (name) =>
        name.length <= 253 &&
        !isIP(name) &&
        name.includes('.') &&
        // A wildcard may only be the whole first label, above at least a two-label domain.
        name
          .replace(/^\*\.(?=[^.]+\.)/, '')
          .split('.')
          .every((label) => dnsLabel.test(label)),
    )
    ? names.sort()
    : null;
}

export function letsEncryptNames(
  domain: string,
  fullchain: string | null,
  issuer = "Let's Encrypt",
) {
  if (!fullchain) return null;
  try {
    const leaf = new X509Certificate(fullchain);
    if (!leaf.issuer.includes(issuer)) return null;
    const sans = leaf.subjectAltName?.split(', ') ?? [];
    if (sans.some((name) => !name.startsWith('DNS:'))) return null;
    return acmeNames(
      domain,
      sans.map((name) => name.slice(4)),
    );
  } catch {
    return null;
  }
}

export function readIssuanceNames(value: FormDataEntryValue | null) {
  if (typeof value !== 'string' || value.length > 25_400) return null;
  const entries = value
    .split(/\r?\n/)
    .map((name) => name.trim())
    .filter(Boolean);
  const domain = entries[0]?.toLowerCase();
  if (!domain || entries.length > 100) return null;
  const names = acmeNames(domain, entries);
  return names && { domain, names };
}
