import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import {
  accessTransaction,
  createAccessGroup,
  listAccessGroups,
  setAccessGroupPermissions,
} from './access-control.js';
import { openDatabase } from './index.js';
import { userGroups } from './inventory-schema.js';

const url = Bun.env.CBP_TEST_DATABASE_URL;

test.skipIf(!url)('membership checks observe a concurrent privilege change after it commits', async () => {
  const db = openDatabase(url);
  const id = (await createAccessGroup(db, randomUUID()))!;
  try {
    let membershipCheck: Promise<string[] | undefined> | undefined;
    await accessTransaction(db, async (tx) => {
      await setAccessGroupPermissions(tx, id, ['sudo']);
      const [lock] = await db.execute(sql`select pg_try_advisory_xact_lock(hashtext('cbp:access-management')) as acquired`);
      expect(lock.acquired).toBe(false);
      membershipCheck = accessTransaction(db, async (other) =>
        (await listAccessGroups(other)).find((group) => group.id === id)?.permissions,
      );
    });
    expect(await membershipCheck).toEqual(['sudo']);
  } finally {
    await db.delete(userGroups).where(eq(userGroups.id, id));
    await db.$client.close();
  }
});
