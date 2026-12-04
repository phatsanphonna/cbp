import { error } from '@sveltejs/kit';
import { accessTransaction, findAccessActor } from '@cbp/database/access-control';
import { hasPermission, type AccessPermission } from './access-control.js';
import { isAdminEmail } from './auth.js';
import { getDatabase } from './database.js';

type Transaction = Parameters<Parameters<typeof accessTransaction>[1]>[0];
type Actor = { isAdmin: boolean; permissions: string[] };

export function withAccessChange<T>(
  actorId: string,
  permission: AccessPermission,
  change: (db: Transaction, actor: Actor) => Promise<T>,
) {
  return accessTransaction(getDatabase(), async (db) => {
    const account = await findAccessActor(db, actorId);
    if (!account) error(403, 'Your account is no longer active.');
    const actor = { isAdmin: isAdminEmail(account.email), permissions: account.permissions };
    if (!hasPermission(actor, permission)) error(403, 'You no longer have the required permission.');
    return change(db, actor);
  });
}
