import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { addAssetOwner, canAccessAsset, setAssetOwners, visibleAssetIds } from './asset-owners.js';
import { user } from './auth-schema.js';
import { openDatabase } from './index.js';
import { listCertificates, listHosts, registerHost, removeCertificate } from './inventory.js';
import {
  assetAccess,
  assetOwners,
  certificates,
  hosts,
  userGroupMembers,
  userGroups,
} from './inventory-schema.js';

const databaseURL = Bun.env.CBP_TEST_DATABASE_URL;

test.skipIf(!databaseURL)('owners limit who sees certificates, hosts, and credentials', async () => {
  const db = openDatabase(databaseURL);
  const [owner, member, stranger] = [randomUUID(), randomUUID(), randomUUID()];
  const certificateId = randomUUID();
  const hostId = randomUUID();
  const credentialId = randomUUID();
  const createdId = randomUUID();
  let groupId = 0;
  try {
    await db.insert(user).values(
      [owner, member, stranger].map((id) => ({ id, name: id, email: `${id}@example.test` })),
    );
    [{ id: groupId }] = await db
      .insert(userGroups)
      .values({ name: randomUUID() })
      .returning({ id: userGroups.id });
    await db.insert(userGroupMembers).values({ groupId, userId: member });
    await db.insert(certificates).values({
      id: certificateId,
      domain: `${certificateId}.example.test`,
      issuer: 'test',
      serial: certificateId,
      validFrom: new Date(0),
      validUntil: new Date('2099-01-01'),
    });
    await db.insert(hosts).values({ id: hostId, name: `${hostId}.example.test` });

    const as = (userId: string, groupIds: number[] = []) => ({ userId, groupIds });
    const seesCertificate = async (viewer: ReturnType<typeof as> | null) =>
      (await listCertificates(db, undefined, viewer ?? undefined)).some(
        ({ id }) => id === certificateId,
      );

    const failedName = randomUUID();
    await expect(registerHost(db, { name: failedName }, randomUUID())).rejects.toThrow();
    expect((await listHosts(db)).some((host) => host.name === failedName)).toBe(false);

    // Missing ownership is private, including when a Vault write has no database record.
    expect(await seesCertificate(as(stranger))).toBe(false);
    expect(await canAccessAsset(db, 'credential', credentialId, as(stranger))).toBe(false);

    expect(
      await setAssetOwners(db, 'certificate', certificateId, [owner], [groupId], false, false),
    ).toBe('saved');
    await setAssetOwners(db, 'host', hostId, [owner], [], false, false);
    await setAssetOwners(db, 'credential', credentialId, [], [groupId], false, false);
    expect(await setAssetOwners(db, 'host', hostId, [randomUUID()], [], false, false)).toBe(
      'invalid-owners',
    );

    expect(await seesCertificate(as(owner))).toBe(true);
    expect(await seesCertificate(as(member, [groupId]))).toBe(true);
    expect(await seesCertificate(as(stranger))).toBe(false);
    expect(await seesCertificate(null)).toBe(true);

    const hostIds = async (viewer: ReturnType<typeof as>) =>
      (await listHosts(db, viewer)).map(({ id }) => id);
    expect(await hostIds(as(owner))).toContain(hostId);
    expect(await hostIds(as(member, [groupId]))).not.toContain(hostId);

    expect(await visibleAssetIds(db, 'credential', [credentialId], as(member, [groupId]))).toEqual([
      credentialId,
    ]);
    expect(await visibleAssetIds(db, 'credential', [credentialId], as(owner))).toEqual([]);

    // Everyone opens an owned asset without dropping its list.
    await setAssetOwners(db, 'credential', credentialId, [], [groupId], true, false);
    expect(await visibleAssetIds(db, 'credential', [credentialId], as(stranger))).toEqual([
      credentialId,
    ]);
    expect(await seesCertificate(as(stranger))).toBe(false);

    // The creator stays listed unless Sudo removes them, after which they are no longer locked.
    await addAssetOwner(db, 'credential', createdId, owner);
    expect(await setAssetOwners(db, 'credential', createdId, [member], [], false, false)).toBe(
      'creator-required',
    );
    expect(await setAssetOwners(db, 'credential', createdId, [member], [], false, true)).toBe(
      'saved',
    );
    expect(await setAssetOwners(db, 'credential', createdId, [stranger], [], false, false)).toBe(
      'saved',
    );

    await db.delete(user).where(eq(user.id, owner));
    expect(await hostIds(as(stranger))).not.toContain(hostId);
    expect(await canAccessAsset(db, 'host', hostId, as(stranger))).toBe(false);
    await db.delete(userGroups).where(eq(userGroups.id, groupId));
    expect(await seesCertificate(as(stranger))).toBe(false);
    expect(await canAccessAsset(db, 'credential', credentialId, as(stranger))).toBe(true);

    expect(await removeCertificate(db, certificateId)).toBe(true);
    expect(
      await db.select().from(assetOwners).where(eq(assetOwners.assetId, certificateId)),
    ).toEqual([]);
    expect(
      await db.select().from(assetAccess).where(eq(assetAccess.assetId, certificateId)),
    ).toEqual([]);
  } finally {
    try {
      await db
        .delete(assetOwners)
        .where(inArray(assetOwners.assetId, [certificateId, hostId, credentialId, createdId]));
      await db
        .delete(assetAccess)
        .where(inArray(assetAccess.assetId, [certificateId, hostId, credentialId, createdId]));
      await db.delete(certificates).where(eq(certificates.id, certificateId));
      await db.delete(hosts).where(eq(hosts.id, hostId));
      if (groupId) await db.delete(userGroups).where(eq(userGroups.id, groupId));
      await db.delete(user).where(inArray(user.id, [owner, member, stranger]));
    } finally {
      await db.$client.close();
    }
  }
});
