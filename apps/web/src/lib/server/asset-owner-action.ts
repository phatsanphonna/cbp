import { type AssetKind, setAssetOwners } from '@cbp/database/asset-owners';
import { fail } from '@sveltejs/kit';
import { assetViewer, keepsOwnerAccess } from './access-control.js';
import { getDatabase } from './database.js';

export function readOwnerFields(fields: FormData) {
  const userIds = fields.getAll('ownerUserId');
  const groupIds = fields.getAll('ownerGroupId');
  if (
    !userIds.every((value) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)) ||
    !groupIds.every((value) => typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value))
  )
    return null;
  const groups = groupIds.map(Number);
  if (!groups.every((id) => id <= 2_147_483_647)) return null;
  return { userIds: userIds as string[], groupIds: groups };
}

// The caller has already checked that the viewer can access the asset and holds its manage permission.
export async function setOwnersAction(
  locals: App.Locals,
  kind: AssetKind,
  id: string,
  fields: FormData,
) {
  const owners = readOwnerFields(fields);
  if (!owners) return fail(400, { ownersError: 'Choose valid users and groups.' });
  const everyone = fields.get('everyone') === 'on';
  if (!everyone && !owners.userIds.length && !owners.groupIds.length)
    return fail(400, {
      ownersError: 'Choose at least one user or group, or let everyone see this.',
    });
  const viewer = assetViewer(locals.user);
  if (!keepsOwnerAccess(viewer, owners.userIds, owners.groupIds, everyone))
    return fail(400, {
      ownersError: 'Keep yourself or one of your groups on the access list, or let everyone see this.',
    });
  locals.auditTargetId = id;
  const result = await setAssetOwners(
    getDatabase(),
    kind,
    id,
    owners.userIds,
    owners.groupIds,
    everyone,
    !viewer,
  );
  if (result === 'missing') return fail(404, { ownersError: 'This item no longer exists.' });
  if (result === 'creator-required')
    return fail(403, {
      ownersError: 'The creator must stay on the access list. Only a Sudo user can remove them.',
    });
  if (result === 'invalid-owners')
    return fail(400, { ownersError: 'One or more selected users or groups no longer exist.' });
  return { ownersMessage: 'Access updated.' };
}
