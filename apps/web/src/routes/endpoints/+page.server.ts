import { listHosts } from '@cbp/database/inventory';
import {
  addMonitoredEndpoint,
  findMonitoredEndpoint,
  listAnsibleEndpoints,
  listDeploymentEndpoints,
  listMonitoredEndpoints,
  recordEndpointCheck,
  removeMonitoredEndpoint,
} from '@cbp/database/monitored-endpoints';
import { fail } from '@sveltejs/kit';
import { isIP } from 'node:net';
import { assetViewer, hasPermission } from '#lib/server/access-control.js';
import { getDatabase } from '#lib/server/database.js';
import { dateFormatter } from '#lib/server/date-formatter.js';
import { parseEndpoint } from '#lib/server/deployment-actions.js';
import {
  ansibleProbe,
  checkAnsibleEndpoint,
  checkEndpoint,
  endpointHost,
  serverHostname,
} from '#lib/server/endpoint-check.js';
import { normalizeHostAddress } from '#lib/server/host-address.js';
import type { Actions, PageServerLoad } from './$types';

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const listenerLabels = {
  ready: 'Serving',
  drifted: 'Drifted',
  unreachable: 'Unreachable',
  'tls-error': 'TLS error',
  'not-allowed': 'Not allowed',
} as const;
const status = (label: string, variant: 'destructive' | 'warning' | 'success' | 'outline') => ({
  label,
  variant,
});

export const load: PageServerLoad = async ({ cookies, locals }) => {
  const format = dateFormatter(cookies.get('cbp-time-zone'));
  const db = getDatabase();
  const [monitored, deployed, hosts] = await Promise.all([
    listMonitoredEndpoints(db),
    listDeploymentEndpoints(db, assetViewer(locals.user)),
    // Only hosts the viewer can see, so no hostname leaks through a shared address.
    listHosts(db, assetViewer(locals.user)),
  ]);
  const now = new Date();
  const when = (date: Date | null, missing: string) => (date ? format.format(date) : missing);
  const expired = (date: Date | null) => Boolean(date && date <= now);
  return {
    canManage: hasPermission(locals.user, 'alerts.manage'),
    endpoints: [
      ...monitored.map((row) => ({
        key: `monitored:${row.id}`,
        monitoredId: row.id as string | null,
        checkId: row.id as string | null,
        source: 'Monitored',
        endpoint: row.endpoint,
        detail: row.serverName ?? '',
        hostname: serverHostname(endpointHost(row.endpoint), hosts),
        certificate: row.subject ?? '',
        certificateId: null as string | null,
        issuer: row.issuer ?? '',
        expires: when(row.validUntil, 'Unknown'),
        checked: when(row.checkedAt, 'Not checked yet'),
        status: expired(row.validUntil)
          ? status('Expired', 'destructive')
          : row.error
            ? status(row.error, 'warning')
            : row.subject
              ? status('OK', 'success')
              : status('Pending', 'outline'),
      })),
      ...deployed.map((row) => {
        // The address and name CBP checks, shown the same way as an added endpoint.
        const probe = row.hostName ? ansibleProbe(row.hostName, row.endpoint, row.domain) : null;
        const address = probe?.address ?? row.endpoint;
        const name = probe?.serverName;
        return {
          key: `deployment:${row.id}`,
          monitoredId: null,
          checkId: row.method === 'Ansible' && row.hostName ? row.id : null,
          source: `${row.method} deployment`,
          endpoint: address,
          // Left out when the address already shows the name.
          detail: name && !address.startsWith(`${name}:`) ? name : '',
          hostname: row.hostName ? serverHostname(row.hostName, hosts) : '',
          certificate: row.domain,
          certificateId: row.certificateId,
          issuer: '',
          expires: when(row.servedCertificateExpiresAt, 'Unknown'),
          checked: when(row.listenerCheckedAt, 'Not checked yet'),
          status: expired(row.servedCertificateExpiresAt)
            ? status('Expired', 'destructive')
            : row.listenerStatus === 'ready'
              ? status(listenerLabels.ready, 'success')
              : row.listenerStatus
                ? status(listenerLabels[row.listenerStatus], 'warning')
                : status('Not checked', 'outline'),
        };
      }),
    ].sort((a, b) => a.endpoint.localeCompare(b.endpoint)),
  };
};

async function checkNow(id: string, viewer: ReturnType<typeof assetViewer>) {
  const db = getDatabase();
  const row = await findMonitoredEndpoint(db, id);
  if (row) {
    await recordEndpointCheck(db, id, await checkEndpoint(row.endpoint, row.serverName));
    return true;
  }
  const [target] = await listAnsibleEndpoints(db, viewer, id);
  if (!target) return false;
  await checkAnsibleEndpoint(db, target);
  return true;
}

function endpointId(fields: FormData) {
  const id = fields.get('id');
  return typeof id === 'string' && uuid.test(id) ? id : null;
}

// Empty means "use the endpoint's own hostname"; otherwise a DNS name, since SNI cannot carry an IP.
function parseServerName(fields: FormData) {
  const value = fields.get('serverName');
  if (typeof value !== 'string' || !value.trim()) return { serverName: null };
  const name = normalizeHostAddress(value);
  return name && !isIP(name) ? { serverName: name } : null;
}

export const actions: Actions = {
  add: async ({ request, locals }) => {
    const fields = await request.formData();
    const parsed = parseEndpoint(fields);
    if ('message' in parsed) return fail(400, { message: parsed.message });
    const name = parseServerName(fields);
    if (!name) return fail(400, { message: 'Enter the server name as a DNS name, or leave it empty.' });
    const label = name.serverName ? `${parsed.endpoint} (${name.serverName})` : parsed.endpoint;
    const added = await addMonitoredEndpoint(getDatabase(), parsed.endpoint, name.serverName);
    if (!added) return fail(409, { message: `${label} is already monitored.` });
    locals.auditTargetId = added.id;
    await checkNow(added.id, assetViewer(locals.user));
    return { success: `Monitoring ${label}.` };
  },
  check: async ({ request, locals }) => {
    const id = endpointId(await request.formData());
    if (!id) return fail(400, { message: 'Choose an endpoint to check.' });
    locals.auditTargetId = id;
    if (!(await checkNow(id, assetViewer(locals.user))))
      return fail(404, { message: 'This endpoint was removed.' });
    return { success: 'Endpoint checked.' };
  },
  remove: async ({ request, locals }) => {
    const id = endpointId(await request.formData());
    if (!id) return fail(400, { message: 'Choose an endpoint to remove.' });
    locals.auditTargetId = id;
    if (!(await removeMonitoredEndpoint(getDatabase(), id)))
      return fail(404, { message: 'This endpoint was already removed.' });
    return { success: 'Endpoint removed.' };
  },
};
