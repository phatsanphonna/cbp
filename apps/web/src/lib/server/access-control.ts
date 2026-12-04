export const accessPermissions = [
  {
    key: 'agents.manage',
    label: 'Manage agents',
    description: 'Invite and reset host agents, and download the agent installer and CA.',
  },
  {
    key: 'alerts.manage',
    label: 'Manage alerts',
    description: 'Clear alerts, configure notification channels, and manage monitored endpoints.',
  },
  {
    key: 'certificates.manage',
    label: 'Manage certificates',
    description:
      'Register, update, and remove certificates, replace their chains, and choose who can see them.',
  },
  {
    key: 'credentials.manage',
    label: 'Manage credentials',
    description:
      'Store, bind, and remove Ansible and saved deployment credentials. Ansible deployments also need Manage deployments.',
  },
  {
    key: 'deployments.manage',
    label: 'Manage deployments',
    description:
      'Start, recover, and cancel deployments, link certificates to hosts, and turn auto-deploy on or off.',
  },
  {
    key: 'groups.manage',
    label: 'Manage groups',
    description:
      'Create, rename, and remove groups and change their members. Without Sudo, only for groups whose permissions you already hold.',
  },
  {
    key: 'hosts.manage',
    label: 'Manage hosts',
    description: 'Register, update, and remove hosts, and choose who can see them.',
  },
  {
    key: 'permissions.manage',
    label: 'Manage permissions',
    description:
      'Grant any permission except Sudo to groups and users, including yourself. Treat this as near-administrator access.',
  },
  {
    key: 'renewals.manage',
    label: 'Manage renewals',
    description: 'Renew certificates now and turn automatic renewal on or off.',
  },
  {
    key: 'sudo',
    label: 'Sudo',
    description:
      'Full administrator access, including assets owned by others. Only a Sudo user can grant it.',
  },
  {
    key: 'users.manage',
    label: 'Manage users',
    description: 'Create and remove user accounts.',
  },
] as const;

export type AccessPermission = (typeof accessPermissions)[number]['key'];

type AccessUser = {
  isAdmin: boolean;
  permissions: string[];
} | null;

export function hasPermission(user: AccessUser | undefined, permission: AccessPermission) {
  return Boolean(
    user?.isAdmin || user?.permissions.includes('sudo') || user?.permissions.includes(permission),
  );
}

// Admins and sudo see every asset (null); everyone else is limited to explicitly shared or owned assets.
export function assetViewer(
  user: (NonNullable<AccessUser> & { id: string; groupIds: number[] }) | null | undefined,
) {
  if (!user) return { userId: '', groupIds: [] };
  if (hasPermission(user, 'sudo')) return null;
  return { userId: user.id, groupIds: user.groupIds };
}

// Without a bypass, the actor must stay able to see the asset, so they cannot lock themselves out.
export function keepsOwnerAccess(
  viewer: ReturnType<typeof assetViewer>,
  userIds: string[],
  groupIds: number[],
  everyone: boolean,
) {
  return (
    !viewer ||
    everyone ||
    userIds.includes(viewer.userId) ||
    groupIds.some((groupId) => viewer.groupIds.includes(groupId))
  );
}

// Without sudo, an actor may only add or remove members of groups whose permissions they already hold.
export function canChangeGroupMembership(
  actor: AccessUser | undefined,
  groups: { permissions: string[] }[],
) {
  return (
    hasPermission(actor, 'sudo') ||
    groups.every(({ permissions }) =>
      permissions.every((permission) => actor?.permissions.includes(permission)),
    )
  );
}

// Granting or revoking sudo directly requires sudo.
export function canChangeSudoGrant(
  actor: AccessUser | undefined,
  before: string[],
  after: string[],
) {
  return hasPermission(actor, 'sudo') || before.includes('sudo') === after.includes('sudo');
}

export function requiredWritePermission(
  route: string,
  action: string,
): AccessPermission | null | undefined {
  if (['/signin', '/signout', '/account/password'].includes(route)) return null;
  if (route === '/users') {
    if (action === 'assignGroups') return 'groups.manage';
    if (action === 'assignPermissions') return 'permissions.manage';
  }
  if (['/users', '/users/new'].includes(route)) return 'users.manage';
  if (route === '/groups')
    return action === 'savePermissions' ? 'permissions.manage' : 'groups.manage';
  if (['/hosts', '/hosts/new'].includes(route)) return 'hosts.manage';
  if (route === '/hosts/[id]') {
    if (['linkDeployment', 'updateEndpoint', 'removeDeployment'].includes(action))
      return 'deployments.manage';
    if (action === 'saveSshHostKey') return 'sudo';
    if (action === 'bindCredential') return 'credentials.manage';
    if (['inviteAgent', 'resetAgent'].includes(action)) return 'agents.manage';
    return 'hosts.manage';
  }
  if (['/certificates', '/certificates/new'].includes(route)) return 'certificates.manage';
  if (route === '/certificates/[id]') {
    if (
      ['deploy', 'deployAnsible', 'deployMixed', 'enableAutoDeploy', 'disableAutoDeploy'].includes(
        action,
      )
    )
      return 'deployments.manage';
    if (['enableRenewal', 'disableRenewal', 'renewNow'].includes(action)) return 'renewals.manage';
    if (action === 'deleteCredential') return 'credentials.manage';
    return 'certificates.manage';
  }
  if (route === '/certificates/[id]/deploy') return 'deployments.manage';
  if (route === '/deployments/[id]') return 'deployments.manage';
  if (['/alerts', '/alerts/channels', '/endpoints'].includes(route)) return 'alerts.manage';
  if (route === '/ansible-credentials') return 'credentials.manage';
  if (['/api/agent-ca', '/api/agent-download/[arch]'].includes(route)) return 'agents.manage';
}

// Names the permission a blocked form action needs; unlisted actions fall back to Sudo.
export function writeDeniedMessage(route: string, action: string) {
  const key = requiredWritePermission(route, action) ?? 'sudo';
  const label = accessPermissions.find((permission) => permission.key === key)?.label;
  return `This change needs the ${label} permission.`;
}

// ActionResult data is devalue-encoded; this is a valid devalue encoding of `{ message }`.
export function devaluedMessage(message: string) {
  return JSON.stringify([{ message: 1 }, message]);
}

export function canWriteRouteAction(user: AccessUser | undefined, route: string, action: string) {
  const permission = requiredWritePermission(route, action);
  if (permission === null) return true;
  if (permission) return hasPermission(user, permission);
  return Boolean(user?.isAdmin || user?.permissions.includes('sudo'));
}
