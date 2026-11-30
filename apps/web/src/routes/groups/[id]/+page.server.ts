import { listAccessGroups, listAccessUsers } from '@cbp/database/access-control';
import { error } from '@sveltejs/kit';
import { accessPermissions, hasPermission } from '#lib/server/access-control.js';
import { getDatabase } from '#lib/server/database.js';
import type { PageServerLoad } from './$types';

// Changes post to the /groups actions, so this page only loads.
export const load: PageServerLoad = async ({ locals, params }) => {
  const db = getDatabase();
  const id = Number(params.id);
  const [groups, users] = await Promise.all([listAccessGroups(db), listAccessUsers(db)]);
  const group = groups.find((entry) => entry.id === id);
  if (!group) error(404, 'Group not found');
  return {
    group,
    users: users.map(({ id, name, email }) => ({ id, name, email })),
    permissions: accessPermissions,
    canManageGroups: hasPermission(locals.user, 'groups.manage'),
    canManagePermissions: hasPermission(locals.user, 'permissions.manage'),
  };
};
