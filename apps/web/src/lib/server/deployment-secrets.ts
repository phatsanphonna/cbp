import { CBP_VAULT_ADDR, CBP_VAULT_CA_FILE, CBP_VAULT_TOKEN } from '$app/env/private';
import { readFileSync } from 'node:fs';
import { createVaultClient } from './vault-client.js';

const lifetimeMs = 10 * 60_000;
const secrets = new Map<string, { value: string; expiresAt: number }>();
const idPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

function vault() {
  if (!CBP_VAULT_ADDR && !CBP_VAULT_TOKEN) return null;
  if (!CBP_VAULT_ADDR || !CBP_VAULT_TOKEN) throw new Error('Vault configuration is incomplete');
  return createVaultClient(
    CBP_VAULT_ADDR,
    CBP_VAULT_TOKEN,
    CBP_VAULT_CA_FILE ? readFileSync(CBP_VAULT_CA_FILE) : undefined,
  );
}

function path(id: string) {
  if (!idPattern.test(id)) throw new Error('Invalid deployment secret ID');
  return `cbp/data/deployments/${id}`;
}

type SavedKind = 'certificate' | 'ansible' | 'ansible-profile' | 'host-binding';

function savedPath(kind: SavedKind, id: string, section: 'data' | 'metadata') {
  if (!idPattern.test(id)) throw new Error('Invalid certificate ID');
  return `cbp/${section}/credentials/${kind}/${id}`;
}

export function savedCredentialsAvailable() {
  return Boolean(CBP_VAULT_ADDR && CBP_VAULT_TOKEN);
}

export async function hasSavedCredential(kind: SavedKind, id: string) {
  const client = vault();
  if (!client) return false;
  try {
    const metadata = await client.read(savedPath(kind, id, 'metadata'));
    return Number(metadata?.data?.current_version) > 0;
  } catch (error) {
    if ((error as { response?: { statusCode?: number } }).response?.statusCode === 404)
      return false;
    throw error;
  }
}

export async function saveCredential(kind: SavedKind, id: string, value: string) {
  const client = vault();
  if (!client) throw new Error('Vault is required');
  await client.write(savedPath(kind, id, 'metadata'), { max_versions: 1 });
  await client.write(savedPath(kind, id, 'data'), { data: { value } });
}

export async function readSavedCredentialRecord(kind: SavedKind, id: string) {
  const client = vault();
  if (!client) throw new Error('Vault is required');
  const result = await client.read(savedPath(kind, id, 'data'));
  const value: unknown = result?.data?.data?.value;
  if (typeof value !== 'string') throw new Error('Invalid saved credential');
  const created = result?.data?.metadata?.created_time;
  const createdAt =
    typeof created === 'string' && Number.isFinite(Date.parse(created))
      ? new Date(created).toISOString()
      : null;
  return { value, createdAt };
}

export async function readSavedCredential(kind: SavedKind, id: string) {
  return (await readSavedCredentialRecord(kind, id)).value;
}

export async function deleteSavedCredential(kind: SavedKind, id: string) {
  const client = vault();
  if (!client) throw new Error('Vault is required');
  await client.delete(savedPath(kind, id, 'metadata'));
}

export async function listAnsibleCredentialIds() {
  const client = vault();
  if (!client) throw new Error('Vault is required');
  try {
    const listing = await client.list('cbp/metadata/credentials/ansible-profile');
    const keys: unknown = listing?.data?.keys;
    if (!Array.isArray(keys) || !keys.every((id) => typeof id === 'string' && idPattern.test(id)))
      throw new Error('Invalid credential listing');
    return keys as string[];
  } catch (error) {
    if ((error as { response?: { statusCode?: number } }).response?.statusCode === 404) return [];
    throw error;
  }
}

export async function readHostCredentialBinding(hostId: string) {
  try {
    const id = await readSavedCredential('host-binding', hostId);
    if (!idPattern.test(id)) throw new Error('Invalid credential binding');
    return id;
  } catch (error) {
    if ((error as { response?: { statusCode?: number } }).response?.statusCode === 404) return null;
    throw error;
  }
}

export async function keepDeploymentSecret(id: string, value: string) {
  const client = vault();
  if (client) {
    await client.write(path(id), { data: { value } });
    return;
  }
  const now = Date.now();
  for (const [key, secret] of secrets) if (secret.expiresAt <= now) secrets.delete(key);
  if (secrets.size >= 500) throw new Error('Deployment secret capacity reached');
  secrets.set(id, { value, expiresAt: now + lifetimeMs });
}

export async function takeDeploymentSecret(id: string) {
  const client = vault();
  if (client) {
    const result = await client.read(path(id));
    const value: unknown = result?.data?.data?.value;
    if (typeof value !== 'string') throw new Error('Invalid deployment secret');
    await discardDeploymentSecret(id);
    return value;
  }
  const secret = secrets.get(id);
  secrets.delete(id);
  return secret && secret.expiresAt > Date.now() ? secret.value : null;
}

export async function discardDeploymentSecret(id: string) {
  const client = vault();
  if (client) {
    path(id);
    await client.delete(`cbp/metadata/deployments/${id}`);
  } else {
    secrets.delete(id);
  }
}

export async function cleanupDeploymentSecrets() {
  const client = vault();
  if (!client) return;
  let listing;
  try {
    listing = await client.list('cbp/metadata/deployments');
  } catch (error) {
    if ((error as { response?: { statusCode?: number } }).response?.statusCode === 404) return;
    throw error;
  }
  const ids: unknown = listing?.data?.keys;
  if (!Array.isArray(ids)) throw new Error('Invalid Vault secret listing');
  for (const id of ids) {
    if (typeof id !== 'string' || !idPattern.test(id)) continue;
    let metadata;
    try {
      metadata = await client.read(`cbp/metadata/deployments/${id}`);
    } catch (error) {
      if ((error as { response?: { statusCode?: number } }).response?.statusCode === 404) continue;
      throw error;
    }
    const created = Date.parse(metadata?.data?.created_time);
    // Jobs expire within 15 minutes; allow extra time for interrupted requests.
    if (Number.isFinite(created) && created < Date.now() - 60 * 60_000)
      await discardDeploymentSecret(id);
  }
}
