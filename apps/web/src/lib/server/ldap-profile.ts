import type { Entry } from 'ldapts';

export type LdapProfile = { username: string; name: string; email: string };

// RFC 4515: escape characters that would change the meaning of a search filter.
export function escapeLdapFilter(value: string) {
  return value.replace(
    /[\\*()\0]/g,
    (char) => `\\${char.charCodeAt(0).toString(16).padStart(2, '0')}`,
  );
}

export function userFilter(template: string, login: string) {
  return template.replaceAll('{username}', escapeLdapFilter(login));
}

function attribute(entry: Entry, name: string) {
  const key = Object.keys(entry).find((key) => key.toLowerCase() === name.toLowerCase());
  const value = key ? entry[key] : undefined;
  const first = Array.isArray(value) ? value[0] : value;
  return first === undefined ? undefined : String(first).trim() || undefined;
}

export function ldapProfile(entry: Entry, usernameAttribute: string): LdapProfile | null {
  const username = attribute(entry, usernameAttribute)?.toLowerCase();
  if (!username) return null;
  return {
    username,
    name: attribute(entry, 'displayName') ?? attribute(entry, 'cn') ?? username,
    // CBP needs a unique email; `.invalid` can never belong to a real mailbox.
    email: attribute(entry, 'mail')?.toLowerCase() ?? `${username}@ldap.invalid`,
  };
}
