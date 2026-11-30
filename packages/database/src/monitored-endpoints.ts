import { and, asc, eq } from 'drizzle-orm';
import { visibleAsset, type Viewer } from './asset-owners.js';
import type { openDatabase } from './index.js';
import { certificates, deployments, hosts, monitoredEndpoints } from './inventory-schema.js';

type Database = ReturnType<typeof openDatabase>;

export type EndpointCheck =
  | { subject: string; issuer: string; validUntil: Date; error: string | null }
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

// A failed check only records the error, so the last known certificate keeps driving expiry alerts.
export function recordEndpointCheck(db: Database, id: string, check: EndpointCheck) {
  return db
    .update(monitoredEndpoints)
    .set({ ...check, checkedAt: new Date() })
    .where(eq(monitoredEndpoints.id, id));
}
