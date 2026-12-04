import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { expiryLevel, reconcileAlerts } from './alerts.js';
import { listAlerts } from './inventory.js';
import { openDatabase } from './index.js';
import { alerts, certificates, deployments, monitoredEndpoints } from './inventory-schema.js';

const databaseURL = Bun.env.CBP_TEST_DATABASE_URL;

test.skipIf(!databaseURL)('drifted listeners raise an alert that resolves once fixed', async () => {
  const db = openDatabase(databaseURL);
  const certificateId = randomUUID();
  const domain = `${randomUUID()}.example.test`;
  try {
    await db.insert(certificates).values({
      id: certificateId,
      domain,
      issuer: 'test',
      serial: certificateId,
      validFrom: new Date(0),
      validUntil: new Date('2099-01-01'),
    });
    const [deployment] = await db
      .insert(deployments)
      .values({
        certificateId,
        endpoint: domain,
        method: 'Agent',
        listenerStatus: 'drifted',
      })
      .returning({ id: deployments.id });
    const ruleKey = `listener-drift:${deployment.id}`;
    const open = () =>
      db
        .select()
        .from(alerts)
        .where(eq(alerts.ruleKey, ruleKey))
        .then(([alert]) => alert);

    await reconcileAlerts(db);
    const raised = await open();
    expect(raised).toMatchObject({
      severity: 'High',
      targetId: certificateId,
      resolvedAt: null,
    });

    await db
      .update(deployments)
      .set({ listenerStatus: 'ready' })
      .where(eq(deployments.id, deployment.id));
    await reconcileAlerts(db);
    expect((await open())?.resolvedAt).toBeInstanceOf(Date);
  } finally {
    try {
      await db.delete(alerts).where(eq(alerts.targetId, certificateId));
      await db.delete(certificates).where(eq(certificates.id, certificateId));
    } finally {
      await db.$client.close();
    }
  }
});

test.skipIf(!databaseURL)('expiring endpoints raise an alert that resolves once renewed', async () => {
  const db = openDatabase(databaseURL);
  const [endpoint] = await db
    .insert(monitoredEndpoints)
    .values({ endpoint: `${randomUUID()}.example.test:443`, validUntil: new Date() })
    .returning({ id: monitoredEndpoints.id });
  try {
    const open = () =>
      db
        .select()
        .from(alerts)
        .where(eq(alerts.ruleKey, `endpoint-expiry:${endpoint.id}`))
        .then(([alert]) => alert);

    await reconcileAlerts(db);
    expect(await open()).toMatchObject({ severity: 'Critical', resolvedAt: null });
    const visible = await listAlerts(db, true, { userId: randomUUID(), groupIds: [] });
    expect(visible.some((row) => row.targetId === endpoint.id)).toBe(true);

    await db
      .update(monitoredEndpoints)
      .set({ validUntil: new Date('2099-01-01') })
      .where(eq(monitoredEndpoints.id, endpoint.id));
    await reconcileAlerts(db);
    expect((await open())?.resolvedAt).toBeInstanceOf(Date);
  } finally {
    try {
      await db.delete(alerts).where(eq(alerts.targetId, endpoint.id));
      await db.delete(monitoredEndpoints).where(eq(monitoredEndpoints.id, endpoint.id));
    } finally {
      await db.$client.close();
    }
  }
});

test('expiry levels start with Info at 60 days', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  const at = (days: number) => expiryLevel(new Date(now.getTime() + days * 86_400_000), now);
  expect(at(61)).toBeNull();
  expect(at(60)?.severity).toBe('Info');
  expect(at(30)?.severity).toBe('Warning');
  expect(at(7)?.severity).toBe('High');
  expect(at(0)?.severity).toBe('Critical');
});

test.skipIf(!databaseURL)('failing endpoint checks raise an Info alert until a check succeeds', async () => {
  const db = openDatabase(databaseURL);
  const [endpoint] = await db
    .insert(monitoredEndpoints)
    .values({ endpoint: `${randomUUID()}.example.test:443`, error: 'Timed out' })
    .returning({ id: monitoredEndpoints.id });
  const open = () =>
    db
      .select()
      .from(alerts)
      .where(eq(alerts.ruleKey, `endpoint-error:${endpoint.id}`))
      .then(([alert]) => alert);
  try {
    await reconcileAlerts(db);
    expect(await open()).toMatchObject({ severity: 'Info', resolvedAt: null });
    await db
      .update(monitoredEndpoints)
      .set({ error: null })
      .where(eq(monitoredEndpoints.id, endpoint.id));
    await reconcileAlerts(db);
    expect((await open())?.resolvedAt).toBeInstanceOf(Date);
  } finally {
    try {
      await db.delete(alerts).where(eq(alerts.targetId, endpoint.id));
      await db.delete(monitoredEndpoints).where(eq(monitoredEndpoints.id, endpoint.id));
    } finally {
      await db.$client.close();
    }
  }
});

test.skipIf(!databaseURL)('a failed renewal stays alerted through its retry', async () => {
  const db = openDatabase(databaseURL);
  const certificateId = randomUUID();
  const ruleKey = `renewal-failed:${certificateId}`;
  const open = () =>
    db
      .select()
      .from(alerts)
      .where(and(eq(alerts.ruleKey, ruleKey), isNull(alerts.resolvedAt)))
      .then(([alert]) => alert);
  try {
    await db.insert(certificates).values({
      id: certificateId,
      domain: `${randomUUID()}.example.test`,
      issuer: 'test',
      serial: certificateId,
      validFrom: new Date(0),
      validUntil: new Date('2099-01-01'),
      renewalError: 'Renewal failed.',
      renewalRetryAt: new Date(Date.now() + 3_600_000),
    });
    await reconcileAlerts(db);
    const raised = await open();
    expect(raised).toMatchObject({ severity: 'Info' });

    // A retry in progress clears the error but must not resolve the alert.
    await db.update(certificates).set({ renewalError: null }).where(eq(certificates.id, certificateId));
    await reconcileAlerts(db);
    expect((await open())?.id).toBe(raised.id);

    // Success clears the retry time as well.
    await db.update(certificates).set({ renewalRetryAt: null }).where(eq(certificates.id, certificateId));
    await reconcileAlerts(db);
    expect(await open()).toBeUndefined();

    // A warning saved after a successful renewal (no retry time) is not a failure.
    await db
      .update(certificates)
      .set({ renewalError: 'Vault is not configured.' })
      .where(eq(certificates.id, certificateId));
    await reconcileAlerts(db);
    expect(await open()).toBeUndefined();
  } finally {
    try {
      await db.delete(alerts).where(eq(alerts.targetId, certificateId));
      await db.delete(certificates).where(eq(certificates.id, certificateId));
    } finally {
      await db.$client.close();
    }
  }
});
