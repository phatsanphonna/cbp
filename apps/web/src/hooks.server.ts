import { building, dev } from '$app/env';
import { resolve as resolvePath } from '$app/paths';
import { reconcileAlerts } from '@cbp/database/alerts';
import { expireDeploymentJobs } from '@cbp/database/deployment-jobs';
import { error, json, redirect } from '@sveltejs/kit';
import { sequence, type Handle, type HandleServerError } from '@sveltejs/kit/hooks';
import { auditUserAction } from '#lib/server/audit-action.js';
import { deliverAlertNotifications } from '#lib/server/alert-notifications.js';
import { getAuth, isAdminEmail } from '#lib/server/auth.js';
import { advisoryLock, runLocked } from '#lib/server/background-lock.js';
import { getDatabase, openLockConnection } from '#lib/server/database.js';
import { cleanupDeploymentSecrets } from '#lib/server/deployment-secrets.js';
import { checkMonitoredEndpoints } from '#lib/server/endpoint-check.js';
import {
  assetViewer,
  canWriteRouteAction,
  devaluedMessage,
  hasPermission,
  writeDeniedMessage,
} from '#lib/server/access-control.js';
import { listUserGroupIds, listUserPermissions } from '@cbp/database/access-control';
import { canAccessAsset } from '@cbp/database/asset-owners';
import {
  renewalAvailable,
  renewDueCertificate,
  selfSignedRenewalAvailable,
} from '#lib/server/lets-encrypt.js';
import { isDirectHttps } from '#lib/server/trusted-transport.js';

const controllerRoutes = [
  '/api/internal/controller/check-in',
  '/api/internal/controller/deployment-claim',
  '/api/internal/controller/deployment-log',
  '/api/internal/controller/deployment-result',
  '/api/internal/controller/enroll',
  '/api/internal/controller/heartbeat',
  '/api/internal/controller/invite',
  '/api/internal/controller/probe-hosts',
  '/api/internal/controller/probe-results',
  '/api/internal/controller/revoke',
  '/api/internal/controller/unregister',
];

const live = globalThis as typeof globalThis & {
  cbpTimers?: Record<string, ReturnType<typeof setInterval>>;
};
const timers = new Map<string, ReturnType<typeof setInterval>>();
let lockConnection: Bun.SQL | undefined;
const logCause = (message: string) => (failure: unknown) =>
  console.error(message, failure instanceof Error ? (failure.cause ?? failure) : failure);
const log = (message: string) => () => console.error(message);

// Runs a task now and every ms, skipping a tick while the previous run is still going
// or while another web replica holds the task's lock.
function every(name: string, ms: number, task: () => Promise<unknown>) {
  // Vite can replace the hooks module while the previous interval is still running.
  clearInterval(live.cbpTimers?.[name]);
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await runLocked(advisoryLock((lockConnection ??= openLockConnection()), name), task);
    } catch {
      console.error(`Background task ${name} failed`);
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(run, ms);
  timer.unref();
  timers.set(name, timer);
  (live.cbpTimers ??= {})[name] = timer;
}

export function init() {
  if (building || timers.size) return;
  every('expiry', 10_000, () =>
    expireDeploymentJobs(getDatabase()).catch(
      logCause('Could not clear expired certificate deployment jobs'),
    ),
  );
  every('alerts', 60_000, async () => {
    await reconcileAlerts(getDatabase()).catch(logCause('Could not reconcile alerts'));
    await deliverAlertNotifications(getDatabase()).catch(
      log('Could not process alert notifications'),
    );
    await cleanupDeploymentSecrets().catch(log('Could not clean up Vault deployment secrets'));
  });
  every('endpoints', 60 * 60_000, () =>
    checkMonitoredEndpoints(getDatabase()).catch(log('Could not check monitored endpoints')),
  );
  if (renewalAvailable || selfSignedRenewalAvailable)
    every('renewal', 60_000, () =>
      renewDueCertificate().catch(log('Could not process the certificate renewal queue')),
    );
}

import.meta.hot?.dispose(() => {
  for (const [name, timer] of timers) {
    clearInterval(timer);
    if (live.cbpTimers?.[name] === timer) delete live.cbpTimers[name];
  }
  timers.clear();
  void lockConnection?.close();
  lockConnection = undefined;
});

// Block framing (clickjacking) and sniffing on every response, including API routes.
const securityHeaders = {
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
};

const addSecurityHeaders: Handle = async ({ event, resolve }) => {
  const response = await resolve(event);
  for (const [name, value] of Object.entries(securityHeaders)) response.headers.set(name, value);
  // Pages get the full policy from kit.csp in vite.config.ts; keep frame blocking on the rest.
  if (!response.headers.has('content-security-policy'))
    response.headers.set('content-security-policy', "frame-ancestors 'none'");
  if (event.url.protocol === 'https:')
    response.headers.set('strict-transport-security', 'max-age=31536000');
  return response;
};

// Controller routes are only for the controller, which never connects over direct HTTPS.
const blockDirectControllerAccess: Handle = ({ event, resolve }) => {
  const { id } = event.route;
  if (!building && id && controllerRoutes.includes(id) && isDirectHttps(event))
    error(404, 'Not found');
  return resolve(event);
};

// Routes that authenticate with their own token, or need no session at all.
function isSessionless(id: string | null) {
  return (
    building ||
    !id ||
    controllerRoutes.includes(id) ||
    id === '/api/internal/ansible' ||
    id === '/[x+2e]well-known/acme-challenge/[token]'
  );
}

const authenticate: Handle = async ({ event, resolve }) => {
  const session = await getAuth().api.getSession({
    headers: event.request.headers,
  });
  const user = session?.user;
  if (user) event.locals.auditActor = { id: user.id, name: user.name };
  const isAdmin = user ? isAdminEmail(user.email) : false;
  const [permissions, groupIds] =
    user && !isAdmin
      ? await Promise.all([
          listUserPermissions(getDatabase(), user.id),
          listUserGroupIds(getDatabase(), user.id),
        ])
      : [[], []];
  event.locals.user = user
    ? {
        id: user.id,
        groupIds,
        name: user.name,
        email: user.email,
        username: user.displayUsername ?? user.username,
        image: user.image,
        isAdmin,
        permissions,
      }
    : null;
  return resolve(event);
};

const requireSignIn: Handle = ({ event, resolve }) => {
  if (event.route.id === '/signin') {
    if (event.locals.user) redirect(303, resolvePath('/'));
  } else if (!event.locals.user) {
    redirect(303, resolvePath('/signin'));
  }
  return resolve(event);
};

// Runs before the permission checks so that denied writes are audited too.
const audit: Handle = ({ event, resolve }) => auditUserAction(event, () => resolve(event));

const checkRoutePermission: Handle = ({ event, resolve }) => {
  const id = event.route.id ?? '';
  const user = event.locals.user;
  if (id === '/users') {
    if (
      !hasPermission(user, 'users.manage') &&
      !hasPermission(user, 'groups.manage') &&
      !hasPermission(user, 'permissions.manage')
    )
      error(403, 'User, group, or permission management access is required.');
  } else if (id.startsWith('/users/')) {
    if (!hasPermission(user, 'users.manage')) error(403, 'User management permission is required.');
  }
  if (
    (id === '/groups' || id === '/groups/[id]') &&
    !hasPermission(user, 'groups.manage') &&
    !hasPermission(user, 'permissions.manage')
  ) {
    error(403, 'Group or permission management access is required.');
  }
  if (id === '/hosts/new' && !hasPermission(user, 'hosts.manage')) {
    error(403, 'Host management permission is required.');
  }
  if (id === '/certificates/new' && !hasPermission(user, 'certificates.manage')) {
    error(403, 'Certificate management permission is required.');
  }
  return resolve(event);
};

const checkWritePermission: Handle = ({ event, resolve }) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(event.request.method)) return resolve(event);
  const id = event.route.id ?? '';
  const action =
    [...event.url.searchParams.keys()].find((key) => key.startsWith('/'))?.slice(1) ?? 'default';
  if (!canWriteRouteAction(event.locals.user, id, action) && event.locals.user) {
    const message = writeDeniedMessage(id, action);
    // Enhanced forms expect an ActionResult; a failure shows up as their usual toast.
    if (event.request.headers.get('x-sveltekit-action') === 'true')
      return json({
        type: 'failure',
        status: 403,
        data: devaluedMessage(message),
      });
    error(403, message);
  }
  if (!event.locals.user && !['/signin'].includes(id)) {
    error(403, 'Sign in to make this change.');
  }
  return resolve(event);
};

// Hide certificates and hosts the viewer does not own.
const checkAssetAccess: Handle = async ({ event, resolve }) => {
  const id = event.route.id ?? '';
  const ownedKind = id.startsWith('/certificates/[id]')
    ? 'certificate'
    : id.startsWith('/hosts/[id]')
      ? 'host'
      : null;
  if (
    ownedKind &&
    !(await canAccessAsset(
      getDatabase(),
      ownedKind,
      event.params.id ?? '',
      assetViewer(event.locals.user),
    ))
  ) {
    error(404, 'Not found');
  }
  return resolve(event);
};

const handleSession = sequence(
  authenticate,
  requireSignIn,
  audit,
  checkRoutePermission,
  checkWritePermission,
  checkAssetAccess,
);

export const handle: Handle = sequence(addSecurityHeaders, blockDirectControllerAccess, (input) => {
  input.event.locals.user = null;
  return isSessionless(input.event.route.id) ? input.resolve(input.event) : handleSession(input);
});

export const handleError: HandleServerError = ({ error: cause, event, kind }) => {
  if (!event.route.id?.startsWith('/deployments')) return;

  const status = kind === 'unknown' ? 500 : cause.status;
  console.error(`Deployment page failed with HTTP ${status}`, cause);
  if (dev && kind === 'unknown' && cause instanceof Error) {
    return { message: cause.message };
  }
};
