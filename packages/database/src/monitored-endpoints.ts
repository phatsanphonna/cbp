import { and, asc, eq, sql } from 'drizzle-orm';
import { visibleAsset, type Viewer } from './asset-owners.js';
import type { openDatabase } from './index.js';
import { certificates, deployments, hosts, monitoredEndpoints } from './inventory-schema.js';

type Database = ReturnType<typeof openDatabase>;

export type EndpointCheck =
  | { subject: string; issuer: string; validUntil: Date; fingerprint: string; error: string | null }
  | { error: string };

export function listMonitoredEndpoints(db: Database) {
  return db
    .select()
    .from(monitoredEndpoints)
    .orderBy(asc(monitoredEndpoints.endpoint), asc(monitoredEndpoints.serverName));
}

// Endpoints CBP deploys certificates to, limited to certificates (and host names) the viewer can see.
export function listDeploymentEndpoints(db: Database, viewer?: Viewer) {
  return db
    .select({
      id: deployments.id,
      endpoint: deployments.endpoint,
      method: deployments.method,
      listenerStatus: deployments.listenerStatus,
      listenerCheckedAt: deployments.listenerCheckedAt,
      servedCertificateExpiresAt: deployments.servedCertificateExpiresAt,
      certificateId: certificates.id,
      domain: certificates.domain,
      hostName: hosts.name,
    })
    .from(deployments)
    .innerJoin(certificates, eq(certificates.id, deployments.certificateId))
    .leftJoin(
      hosts,
      and(eq(hosts.id, deployments.hostId), visibleAsset(db, 'host', hosts.id, viewer)),
    )
    .where(visibleAsset(db, 'certificate', certificates.id, viewer))
    .orderBy(asc(deployments.endpoint), asc(certificates.domain));
}

export async function findMonitoredEndpoint(db: Database, id: string) {
  const [row] = await db.select().from(monitoredEndpoints).where(eq(monitoredEndpoints.id, id));
  return row;
}

export async function addMonitoredEndpoint(
  db: Database,
  endpoint: string,
  serverName: string | null,
) {
  const [row] = await db
    .insert(monitoredEndpoints)
    .values({ endpoint, serverName })
    .onConflictDoNothing()
    .returning({ id: monitoredEndpoints.id });
  return row;
}

export async function removeMonitoredEndpoint(db: Database, id: string) {
  const [row] = await db
    .delete(monitoredEndpoints)
    .where(eq(monitoredEndpoints.id, id))
    .returning({ id: monitoredEndpoints.id });
  return Boolean(row);
}

// Ansible hosts have no agent to report their listener, so the web app probes these itself.
export function listAnsibleEndpoints(db: Database, viewer?: Viewer, id?: string) {
  return db
    .select({
      id: deployments.id,
      endpoint: deployments.endpoint,
      expectedFingerprint: deployments.expectedFingerprint,
      domain: certificates.domain,
      hostName: hosts.name,
    })
    .from(deployments)
    .innerJoin(certificates, eq(certificates.id, deployments.certificateId))
    .innerJoin(hosts, eq(hosts.id, deployments.hostId))
    .where(
      and(
        eq(deployments.method, 'Ansible'),
        id ? eq(deployments.id, id) : undefined,
        visibleAsset(db, 'certificate', certificates.id, viewer),
        visibleAsset(db, 'host', hosts.id, viewer),
      ),
    );
}

type AnsibleEndpoint = Awaited<ReturnType<typeof listAnsibleEndpoints>>[number];

export function recordAnsibleCheck(
  db: Database,
  target: AnsibleEndpoint,
  check: EndpointCheck,
  address: string,
) {
  const served = 'fingerprint' in check ? check : null;
  const expected = target.expectedFingerprint
    ?.replace(/^sha256:/i, '')
    .replaceAll(':', '')
    .toLowerCase();
  return db
    .update(deployments)
    .set({
      listenerStatus: served
        ? expected && served.fingerprint !== expected
          ? 'drifted'
          : 'ready'
        : check.error === 'No certificate presented'
          ? 'tls-error'
          : 'unreachable',
      listenerAddress: address,
      listenerCheckedAt: new Date(),
      listenerFingerprint: served?.fingerprint ?? null,
      servedCertificateExpiresAt: served?.validUntil,
      servedCertificateObservedAt: served ? new Date() : undefined,
    })
    .where(
      and(
        eq(deployments.id, target.id),
        eq(deployments.method, 'Ansible'),
        // Drop the result if the deployment was edited or redeployed during the probe.
        eq(deployments.endpoint, target.endpoint),
        sql`${deployments.expectedFingerprint} is not distinct from ${target.expectedFingerprint}`,
      ),
    );
}

// A failed check only records the error, so the last known certificate keeps driving expiry alerts.
export function recordEndpointCheck(db: Database, id: string, check: EndpointCheck) {
  // Only deployments compare fingerprints; monitored endpoints have no column for it.
  const fields = { ...check, fingerprint: undefined };
  return db
    .update(monitoredEndpoints)
    .set({ ...fields, checkedAt: new Date() })
    .where(eq(monitoredEndpoints.id, id));
}
