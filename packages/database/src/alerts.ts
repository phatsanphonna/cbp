import { and, eq, gt, gte, isNotNull, isNull, like, notInArray, or, sql } from 'drizzle-orm';
import { visibleAlert, type Viewer } from './asset-owners.js';
import type { openDatabase } from './index.js';
import {
  alertDeliveries,
  alerts,
  certificates,
  channels,
  deployments,
  hosts,
  monitoredEndpoints,
} from './inventory-schema.js';

type Database = ReturnType<typeof openDatabase>;
const day = 24 * 60 * 60 * 1000;
const certificateRule = 'certificate-expiry:%';
const hostRule = 'host-no-reply:%';
const driftRule = 'listener-drift:%';
const endpointRule = 'endpoint-expiry:%';
const endpointErrorRule = 'endpoint-error:%';
const renewalRule = 'renewal-failed:%';

export function expiryLevel(validUntil: Date, now: Date) {
  const remaining = validUntil.getTime() - now.getTime();
  if (remaining <= 0) return { severity: 'Critical', condition: 'has expired' } as const;
  if (remaining <= 7 * day) return { severity: 'High', condition: 'expires within 7 days' } as const;
  if (remaining <= 30 * day)
    return { severity: 'Warning', condition: 'expires within 30 days' } as const;
  if (remaining <= 60 * day) return { severity: 'Info', condition: 'expires within 60 days' } as const;
  return null;
}

export type AlertDelivery = {
  alertId: string;
  channelId: number;
  severity: typeof alerts.$inferSelect.severity;
  message: string;
  target: string;
  attempts: number;
};

const severityOrder = sql`array['Info', 'Warning', 'High', 'Critical']`;
const maxAttempts = 5;

export async function claimAlertDeliveries(
  db: Database,
  channelIds: number[],
): Promise<AlertDelivery[]> {
  if (!channelIds.length) return [];
  // Raw SQL rows are untyped; the final select list matches AlertDelivery.
  const rows = await db.execute(sql`
    with candidates as (
      select a.id as alert_id, c.id as channel_id, a.severity, a.message, a.target
      from ${alerts} a
      cross join ${channels} c
      left join ${alertDeliveries} d
        on (d.alert_id, d.channel_id, d.severity) = (a.id, c.id, a.severity)
      where a.resolved_at is null and a.cleared_at is null and c.enabled
        and c.id in (${sql.join(
          channelIds.map((id) => sql`${id}`),
          sql`, `,
        )})
        and (c.certificate_ids is null or (
          (a.rule_key like ${certificateRule} or a.rule_key like ${driftRule}
            or a.rule_key like ${renewalRule})
          and exists (
            select 1 from ${certificates} cert
            where cert.id = any(c.certificate_ids) and cert.id::text = a.target_id
          )
        ))
        and array_position(${severityOrder}, a.severity) >= array_position(${severityOrder}, c.severity)
        and (d.attempts is null or (
          d.delivered_at is null and d.attempts < ${maxAttempts} and d.next_attempt_at <= now()
        ))
      order by array_position(${severityOrder}, a.severity) desc, a.detected_at, a.id, c.id
      limit 10
    ), claimed as (
      insert into ${alertDeliveries} as d
        (alert_id, channel_id, severity, attempts, next_attempt_at)
      select alert_id, channel_id, severity, 1, now() + interval '5 minutes' from candidates
      on conflict (alert_id, channel_id, severity) do update
        set attempts = d.attempts + 1, next_attempt_at = excluded.next_attempt_at
        where d.delivered_at is null and d.attempts < ${maxAttempts} and d.next_attempt_at <= now()
      returning alert_id, channel_id, severity, attempts
    )
    select alert_id as "alertId", channel_id as "channelId", severity, attempts, message, target
    from claimed join candidates using (alert_id, channel_id, severity)
  `);
  return rows as unknown as AlertDelivery[];
}

export async function markAlertDelivered(db: Database, delivery: AlertDelivery) {
  await db
    .update(alertDeliveries)
    .set({ deliveredAt: sql`now()` })
    .where(
      and(
        eq(alertDeliveries.alertId, delivery.alertId),
        eq(alertDeliveries.channelId, delivery.channelId),
        eq(alertDeliveries.severity, delivery.severity),
        eq(alertDeliveries.attempts, delivery.attempts),
      ),
    );
}

export async function clearAlert(db: Database, id: string, viewer?: Viewer) {
  const [cleared] = await db
    .update(alerts)
    .set({ clearedAt: sql`now()` })
    .where(
      and(
        eq(alerts.id, id),
        isNull(alerts.resolvedAt),
        isNull(alerts.clearedAt),
        visibleAlert(db, viewer),
      ),
    )
    .returning({ id: alerts.id });
  return Boolean(cleared);
}

export async function reconcileAlerts(db: Database, now = new Date()) {
  await db.transaction(async (tx) => {
    // Keep the periodic sweep safe when more than one web instance is running.
    await tx.execute(sql`select pg_advisory_xact_lock(1128353868, 1)`);

    const desired: Array<{
      ruleKey: string;
      targetId: string;
      severity: 'Info' | 'Warning' | 'High' | 'Critical';
      message: string;
      target: string;
    }> = [];

    for (const certificate of await tx
      .select({
        id: certificates.id,
        domain: certificates.domain,
        validUntil: certificates.validUntil,
      })
      .from(certificates)) {
      const expiry = expiryLevel(certificate.validUntil, now);
      if (!expiry) continue;
      desired.push({
        ruleKey: `certificate-expiry:${certificate.id}`,
        targetId: certificate.id,
        severity: expiry.severity,
        message: `Certificate for ${certificate.domain} ${expiry.condition}.`,
        target: certificate.domain,
      });
    }

    for (const endpoint of await tx
      .select({
        id: monitoredEndpoints.id,
        endpoint: monitoredEndpoints.endpoint,
        serverName: monitoredEndpoints.serverName,
        validUntil: monitoredEndpoints.validUntil,
        error: monitoredEndpoints.error,
      })
      .from(monitoredEndpoints)) {
      const target = endpoint.serverName
        ? `${endpoint.endpoint} (${endpoint.serverName})`
        : endpoint.endpoint;
      const expiry = endpoint.validUntil && expiryLevel(endpoint.validUntil, now);
      if (expiry)
        desired.push({
          ruleKey: `endpoint-expiry:${endpoint.id}`,
          targetId: endpoint.id,
          severity: expiry.severity,
          message: `Certificate served by ${target} ${expiry.condition}.`,
          target,
        });
      if (endpoint.error)
        desired.push({
          ruleKey: `endpoint-error:${endpoint.id}`,
          targetId: endpoint.id,
          severity: 'Info',
          message: `Check of ${target} failed: ${endpoint.error}.`,
          target,
        });
    }

    // A failure keeps renewal_retry_at; a success clears it, so warnings saved after a success
    // (e.g. Vault not configured) do not alert. A retry clears renewal_error while it runs, so an
    // open alert is kept until the retry succeeds or fails again.
    for (const renewal of await tx
      .select({
        id: certificates.id,
        domain: certificates.domain,
        error: certificates.renewalError,
        openMessage: alerts.message,
      })
      .from(certificates)
      .leftJoin(
        alerts,
        and(
          eq(alerts.ruleKey, sql`'renewal-failed:' || ${certificates.id}`),
          isNull(alerts.resolvedAt),
        ),
      )
      .where(
        or(
          and(isNotNull(certificates.renewalError), isNotNull(certificates.renewalRetryAt)),
          and(gt(certificates.renewalRetryAt, now), isNotNull(alerts.id)),
        ),
      )) {
      desired.push({
        ruleKey: `renewal-failed:${renewal.id}`,
        targetId: renewal.id,
        severity: 'Info',
        message: renewal.error
          ? `Automatic renewal for ${renewal.domain} failed: ${renewal.error}`
          : (renewal.openMessage ?? `Automatic renewal for ${renewal.domain} failed.`),
        target: renewal.domain,
      });
    }

    for (const host of await tx
      .select({
        id: hosts.id,
        name: hosts.name,
      })
      .from(hosts)
      .where(and(eq(hosts.lastPingStatus, 'no-reply'), gte(hosts.consecutivePingFailures, 3)))) {
      desired.push({
        ruleKey: `host-no-reply:${host.id}`,
        targetId: host.id,
        severity: 'High',
        message: `${host.name} has not replied to 3 consecutive probes.`,
        target: host.name,
      });
    }

    for (const drift of await tx
      .select({
        id: deployments.id,
        certificateId: deployments.certificateId,
        endpoint: deployments.endpoint,
        domain: certificates.domain,
        hostName: hosts.name,
      })
      .from(deployments)
      .innerJoin(certificates, eq(certificates.id, deployments.certificateId))
      .leftJoin(hosts, eq(hosts.id, deployments.hostId))
      .where(eq(deployments.listenerStatus, 'drifted'))) {
      const where = drift.hostName ? `${drift.hostName} (${drift.endpoint})` : drift.endpoint;
      desired.push({
        ruleKey: `listener-drift:${drift.id}`,
        // Certificate id lets certificate-scoped channels receive drift alerts.
        targetId: drift.certificateId,
        severity: 'High',
        message: `${where} is not serving the deployed certificate for ${drift.domain}.`,
        target: drift.domain,
      });
    }

    const activeKeys = desired.map(({ ruleKey }) => ruleKey);
    await tx
      .update(alerts)
      .set({ resolvedAt: now })
      .where(
        and(
          isNull(alerts.resolvedAt),
          or(
            like(alerts.ruleKey, certificateRule),
            like(alerts.ruleKey, hostRule),
            like(alerts.ruleKey, driftRule),
            like(alerts.ruleKey, endpointRule),
            like(alerts.ruleKey, endpointErrorRule),
            like(alerts.ruleKey, renewalRule),
          ),
          activeKeys.length ? notInArray(alerts.ruleKey, activeKeys) : undefined,
        ),
      );

    for (const alert of desired) {
      await tx
        .insert(alerts)
        .values(alert)
        .onConflictDoUpdate({
          target: alerts.ruleKey,
          targetWhere: sql`${alerts.resolvedAt} is null`,
          set: {
            severity: alert.severity,
            clearedAt: sql`case
              when array_position(${severityOrder}, excluded.severity) >
                array_position(${severityOrder}, ${alerts.severity}) then null
              else ${alerts.clearedAt}
              end`,
            message: alert.message,
            target: alert.target,
            targetId: alert.targetId,
          },
        });
    }
  });
}
