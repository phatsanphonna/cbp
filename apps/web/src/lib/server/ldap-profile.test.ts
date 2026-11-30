import { describe, expect, test } from 'bun:test';
import { escapeLdapFilter, ldapProfile, userFilter } from './ldap-profile.js';

describe('userFilter', () => {
  test('escapes filter syntax in the login', () => {
    expect(escapeLdapFilter('a*)(uid=*)\\\0')).toBe('a\\2a\\29\\28uid=\\2a\\29\\5c\\00');
    expect(userFilter('(sAMAccountName={username})', '*')).toBe('(sAMAccountName=\\2a)');
  });

  test('fills every placeholder', () => {
    expect(userFilter('(|(uid={username})(mail={username}))', 'ann')).toBe(
      '(|(uid=ann)(mail=ann))',
    );
  });
});

describe('ldapProfile', () => {
  test('reads attributes case-insensitively and lowercases ids', () => {
    expect(
      ldapProfile(
        { dn: 'CN=Ann', samaccountname: 'Ann', displayName: ['Ann Lee'], mail: 'Ann@Corp.local' },
        'sAMAccountName',
      ),
    ).toEqual({ username: 'ann', name: 'Ann Lee', email: 'ann@corp.local' });
  });

  test('falls back to cn and a non-deliverable email', () => {
    expect(ldapProfile({ dn: 'uid=bob', uid: 'bob', cn: 'Bob' }, 'uid')).toEqual({
      username: 'bob',
      name: 'Bob',
      email: 'bob@ldap.invalid',
    });
  });

  test('rejects an entry without the username attribute', () => {
    expect(ldapProfile({ dn: 'uid=x', cn: 'X' }, 'uid')).toBeNull();
  });
});
