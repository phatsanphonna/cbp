import { readFileSync } from 'node:fs';
import {
  CBP_LDAP_BASE_DN,
  CBP_LDAP_BIND_DN,
  CBP_LDAP_BIND_PASSWORD,
  CBP_LDAP_CA_FILE,
  CBP_LDAP_URL,
  CBP_LDAP_USER_FILTER,
  CBP_LDAP_USERNAME_ATTRIBUTE,
} from '$app/env/private';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { Client, InvalidCredentialsError, type Entry } from 'ldapts';
import * as z from 'zod';
import { ldapProfile, userFilter, type LdapProfile } from './ldap-profile.js';

export const ldapProvider = 'ldap';
export const ldapEnabled = Boolean(CBP_LDAP_URL);

/** The directory could not be reached or the service account failed; not a wrong password. */
export class LdapUnavailableError extends Error {}

function connect() {
  const url = new URL(CBP_LDAP_URL ?? '');
  if (url.protocol !== 'ldaps:' && url.protocol !== 'ldap:') {
    throw new LdapUnavailableError('CBP_LDAP_URL must start with ldaps:// or ldap://');
  }
  const tlsOptions = {
    servername: url.hostname,
    ...(CBP_LDAP_CA_FILE ? { ca: readFileSync(CBP_LDAP_CA_FILE) } : {}),
  };
  const client = new Client({ url: url.href, tlsOptions, connectTimeout: 5000, timeout: 10000 });
  return { client, startTls: url.protocol === 'ldap:' ? tlsOptions : undefined };
}

/** Returns the directory profile when the password is right, null when it is not. */
export async function verifyLdapUser(login: string, password: string) {
  // An empty password is an anonymous bind, which most servers accept.
  if (!password) return null;
  const usernameAttribute = CBP_LDAP_USERNAME_ATTRIBUTE || 'sAMAccountName';
  const { client, startTls } = connect();
  try {
    let entries: Entry[];
    try {
      // Plain ldap:// is upgraded so neither password crosses the network in clear text.
      if (startTls) await client.startTLS(startTls);
      await client.bind(CBP_LDAP_BIND_DN ?? '', CBP_LDAP_BIND_PASSWORD ?? '');
      ({ searchEntries: entries } = await client.search(CBP_LDAP_BASE_DN ?? '', {
        scope: 'sub',
        filter: userFilter(CBP_LDAP_USER_FILTER || `(${usernameAttribute}={username})`, login),
        attributes: [usernameAttribute, 'displayName', 'cn', 'mail'],
        sizeLimit: 2,
      }));
    } catch (cause) {
      throw new LdapUnavailableError('LDAP directory search failed', { cause });
    }
    if (entries.length !== 1) return null;
    try {
      await client.bind(entries[0].dn, password);
    } catch (cause) {
      if (cause instanceof InvalidCredentialsError) return null;
      throw new LdapUnavailableError('LDAP user bind failed', { cause });
    }
    return ldapProfile(entries[0], usernameAttribute);
  } finally {
    await client.unbind().catch(() => {});
  }
}

const profileBody = z.object({ username: z.string(), name: z.string(), email: z.string() });

// Starts a session for a profile verifyLdapUser already checked. Server-only: never on the HTTP router.
export const ldapSession = () =>
  ({
    id: 'cbp-ldap',
    endpoints: {
      signInLdap: createAuthEndpoint.serverOnly(
        { method: 'POST', body: profileBody },
        async (ctx) => {
          const profile: LdapProfile = ctx.body;
          const { internalAdapter } = ctx.context;
          const account = await internalAdapter.findAccountByKey({
            providerId: ldapProvider,
            accountId: profile.username,
          });
          let user = account ? await internalAdapter.findUserById(account.userId) : null;
          if (!user) {
            // Never attach a directory login to an existing local user with the same email or username.
            const taken =
              (await internalAdapter.findUserByEmail(profile.email)) ||
              (await ctx.context.adapter.findOne({
                model: 'user',
                where: [{ field: 'username', value: profile.username }],
              }));
            if (taken) throw new APIError('UNAUTHORIZED');
            ({ user } = await internalAdapter.createOAuthUser(
              {
                name: profile.name,
                email: profile.email,
                emailVerified: true,
                username: profile.username,
                displayUsername: profile.username,
              } as Parameters<typeof internalAdapter.createOAuthUser>[0],
              { providerId: ldapProvider, accountId: profile.username },
            ));
          }
          const session = await internalAdapter.createSession(user.id);
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ user });
        },
      ),
    },
  }) satisfies BetterAuthPlugin;
