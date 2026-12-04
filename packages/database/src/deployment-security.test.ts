import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { findAuthUserId, user } from './auth-schema.js';
import {
  claimDeployment,
  expireDeploymentJobs,
  finishDeployment,
  listDeploymentRuns,
  queueDeployments,
} from './deployment-jobs.js';
import { revokeHostAgent } from './host-agents.js';
import { openDatabase } from './index.js';
import { removeHost, saveSshHostKey } from './inventory.js';
import {
  certificates,
  deploymentJobs,
  deploymentRuns,
  deployments,
  hostAgents,
  hosts,
} from './inventory-schema.js';

const databaseURL = Bun.env.CBP_TEST_DATABASE_URL;

test.skipIf(!databaseURL)(
  'Ansible jobs require the matching endpoint and survive agent revocation',
  async () => {
    const db = openDatabase(databaseURL);
    const hostId = randomUUID();
    const certificateId = randomUUID();
    const endpoint = `${hostId}.example.test:443`;
    const id = randomUUID();
    const worker = { method: 'Ansible', endpoint } as const;
    try {
      await db.insert(hosts).values({
        id: hostId,
        name: endpoint,
        agentManaged: true,
        ansibleManaged: true,
      });
      await db.insert(hostAgents).values({ hostId, tokenHash: 'agent-hash' });
      await db.insert(certificates).values({
        id: certificateId,
        domain: endpoint,
        issuer: 'test',
        serial: certificateId,
        fullchain: 'chain',
        validFrom: new Date(0),
        validUntil: new Date('2099-01-01'),
      });
      const [deployment] = await db
        .insert(deployments)
        .values({
          certificateId,
          hostId,
          endpoint,
          engine: 'Nginx',
          method: 'Ansible',
        })
        .returning({ id: deployments.id });
      const job = {
        id,
        deploymentId: deployment.id,
        hostId,
        endpoint,
        engine: 'Nginx',
        fullchain: 'chain',
      };
      const preview = (candidate = job) =>
        queueDeployments(db, { certificateId }, [candidate], 'Ansible', { dryRun: true });
      expect((await preview({ ...job, endpoint: 'changed.example.test:443' })).status).toBe(
        'changed',
      );
      expect(await preview()).toEqual({ status: 'ready' });
      expect(
        await db.select().from(deploymentJobs).where(eq(deploymentJobs.hostId, hostId)),
      ).toHaveLength(0);
      expect(
        await db.select().from(deploymentRuns).where(eq(deploymentRuns.certificateId, certificateId)),
      ).toHaveLength(0);
      expect((await queueDeployments(db, { certificateId }, [job], 'Ansible')).status).toBe(
        'queued',
      );
      expect((await preview()).status).toBe('busy');
      expect(await claimDeployment(db, hostId, 'agent-hash', (row) => row.id)).toBeNull();
      expect(await revokeHostAgent(db, hostId, 'agent-hash')).toBe('ok');
      expect(
        await claimDeployment(
          db,
          hostId,
          { ...worker, endpoint: 'other.example.test:443' },
          (row) => row.id,
        ),
      ).toBeNull();
      await saveSshHostKey(db, hostId, 'current public key');
      expect(await claimDeployment(db, hostId, worker, (row, _, key) => [row.fullchain, key]))
        .toEqual(['chain', 'current public key']);
      expect(await claimDeployment(db, hostId, worker, (row) => row.id)).toBeNull();
      expect(await finishDeployment(db, hostId, worker, id, null)).toBe('ok');
      expect(await finishDeployment(db, hostId, worker, id, null)).toBe('ok');
      const [host] = await db.select().from(hosts).where(eq(hosts.id, hostId));
      const [result] = await db.select().from(deploymentJobs).where(eq(deploymentJobs.id, id));
      expect(host.ansibleSucceeded).toBe(true);
      expect(host.ansibleRunAt).toBeInstanceOf(Date);
      expect(result).toMatchObject({
        method: 'Ansible',
        status: 'Deployed',
      });
    } finally {
      try {
        await db.delete(certificates).where(eq(certificates.id, certificateId));
        await db.delete(hosts).where(eq(hosts.id, hostId));
      } finally {
        await db.$client.close();
      }
    }
  },
);

test.skipIf(!databaseURL)(
  'deployment expiry and enrollment revocation end queued jobs',
  async () => {
    const db = openDatabase(databaseURL);
    const hostId = randomUUID();
    const certificateId = randomUUID();
    const endpoint = `${hostId}.example.test:443`;
    const expiredId = randomUUID();
    const queuedId = randomUUID();
    const agentHash = 'agent-hash';

    try {
      await db.transaction(async (tx) => {
        await tx.insert(hosts).values({ id: hostId, name: endpoint, agentManaged: true });
        await tx.insert(hostAgents).values({ hostId, tokenHash: agentHash });
        await tx.insert(certificates).values({
          id: certificateId,
          domain: endpoint,
          issuer: 'test',
          serial: certificateId,
          validFrom: new Date(0),
          validUntil: new Date('2099-01-01'),
        });
        const [deployment] = await tx
          .insert(deployments)
          .values({
            certificateId,
            hostId,
            endpoint,
            engine: 'Nginx',
            method: 'Agent',
          })
          .returning({ id: deployments.id });
        const [run] = await tx
          .insert(deploymentRuns)
          .values({ slug: hostId, certificateId })
          .returning({ id: deploymentRuns.id });
        const job = {
          deploymentId: deployment.id,
          runId: run.id,
          hostId,
          agentHash,
          endpoint,
          engine: 'Nginx',
          fullchain: 'chain',
          status: 'Queued',
        } as const;
        await tx.insert(deploymentJobs).values([
          { ...job, id: expiredId, expiresAt: new Date(0) },
          { ...job, id: queuedId, expiresAt: new Date(Date.now() + 600_000) },
        ]);
      });
      const readJobs = async () =>
        Object.fromEntries(
          (
            await db
              .select({
                id: deploymentJobs.id,
                status: deploymentJobs.status,
              })
              .from(deploymentJobs)
              .where(inArray(deploymentJobs.id, [expiredId, queuedId]))
          ).map((job) => [job.id, job]),
        );

      await expireDeploymentJobs(db);
      expect((await readJobs())[expiredId]).toMatchObject({ status: 'Expired' });
      expect(await revokeHostAgent(db, hostId, 'different-token')).toBe('denied');
      expect((await readJobs())[queuedId]).toMatchObject({ status: 'Queued' });
      expect(await revokeHostAgent(db, hostId, agentHash)).toBe('ok');
      expect((await readJobs())[queuedId]).toMatchObject({ status: 'Failed' });
    } finally {
      try {
        await db.delete(certificates).where(eq(certificates.id, certificateId));
        await db.delete(hosts).where(eq(hosts.id, hostId));
      } finally {
        await db.$client.close();
      }
    }
  },
);

test.skipIf(!databaseURL)('a host with a running deployment cannot be removed', async () => {
  const db = openDatabase(databaseURL);
  const hostId = randomUUID();
  const certificateId = randomUUID();
  const endpoint = `${hostId}.example.test:443`;
  const jobId = randomUUID();
  try {
    await db.insert(hosts).values({ id: hostId, name: endpoint, agentManaged: true });
    await db.insert(certificates).values({
      id: certificateId,
      domain: endpoint,
      issuer: 'test',
      serial: certificateId,
      validFrom: new Date(0),
      validUntil: new Date('2099-01-01'),
    });
    const [run] = await db
      .insert(deploymentRuns)
      .values({ slug: hostId, certificateId })
      .returning({ id: deploymentRuns.id });
    await db.insert(deploymentJobs).values({
      id: jobId,
      runId: run.id,
      hostId,
      endpoint,
      engine: 'Nginx',
      fullchain: 'chain',
      status: 'Running',
      expiresAt: new Date(Date.now() + 600_000),
    });
    expect(await removeHost(db, hostId)).toBe('busy');
    await db.update(deploymentJobs).set({ status: 'Deployed' }).where(eq(deploymentJobs.id, jobId));
    expect(await removeHost(db, hostId)).toBe('removed');
  } finally {
    try {
      await db.delete(certificates).where(eq(certificates.id, certificateId));
      await db.delete(hosts).where(eq(hosts.id, hostId));
    } finally {
      await db.$client.close();
    }
  }
});

test.skipIf(!databaseURL)('deployment runs filter by search text and status', async () => {
  const db = openDatabase(databaseURL);
  const hostId = randomUUID();
  const certificateId = randomUUID();
  const endpoint = `${hostId}.example.test:443`;
  const slugs = { active: `${hostId}-a`, deployed: `${hostId}-d`, failed: `${hostId}-f` };
  try {
    await db.insert(hosts).values({ id: hostId, name: endpoint, agentManaged: true });
    await db.insert(certificates).values({
      id: certificateId,
      domain: endpoint,
      issuer: 'test',
      serial: certificateId,
      validFrom: new Date(0),
      validUntil: new Date('2099-01-01'),
    });
    const runs = await db
      .insert(deploymentRuns)
      .values(
        Object.values(slugs).map((slug) => ({ slug, certificateId, certificateName: endpoint })),
      )
      .returning({ id: deploymentRuns.id, slug: deploymentRuns.slug });
    const runId = (slug: string) => runs.find((run) => run.slug === slug)!.id;
    const job = { hostId, endpoint, engine: 'Nginx', fullchain: 'chain' } as const;
    const later = new Date(Date.now() + 600_000);
    await db.insert(deploymentJobs).values([
      { ...job, id: randomUUID(), runId: runId(slugs.active), status: 'Running', expiresAt: later },
      { ...job, id: randomUUID(), runId: runId(slugs.deployed), status: 'Deployed', expiresAt: later },
      { ...job, id: randomUUID(), runId: runId(slugs.deployed), status: 'Deployed', expiresAt: later },
      { ...job, id: randomUUID(), runId: runId(slugs.failed), status: 'Deployed', expiresAt: later },
      { ...job, id: randomUUID(), runId: runId(slugs.failed), status: 'Failed', expiresAt: later },
    ]);
    const list = async (filter: Parameters<typeof listDeploymentRuns>[4]) =>
      (await listDeploymentRuns(db, 0, 10, undefined, filter)).map(({ slug }) => slug).sort();
    expect(await list({ search: hostId })).toEqual(Object.values(slugs).sort());
    expect(await list({ search: `${hostId}-d` })).toEqual([slugs.deployed]);
    expect(await list({ search: `${hostId}_%` })).toEqual([]);
    expect(await list({ search: hostId, status: 'active' })).toEqual([slugs.active]);
    expect(await list({ search: hostId, status: 'deployed' })).toEqual([slugs.deployed]);
    expect(await list({ search: hostId, status: 'attention' })).toEqual([slugs.failed]);
  } finally {
    try {
      await db.delete(certificates).where(eq(certificates.id, certificateId));
      await db.delete(hosts).where(eq(hosts.id, hostId));
    } finally {
      await db.$client.close();
    }
  }
});

test.skipIf(!databaseURL)('email and username resolve to the same account ID', async () => {
  const db = openDatabase(databaseURL);
  const id = randomUUID();
  const email = `${id}@example.test`;
  try {
    await db.insert(user).values({ id, name: 'Test account', username: id, email });
    expect(await findAuthUserId(db, email)).toBe(id);
    expect(await findAuthUserId(db, id)).toBe(id);
    expect(await findAuthUserId(db, `missing-${email}`)).toBeUndefined();
  } finally {
    try {
      await db.delete(user).where(eq(user.id, id));
    } finally {
      await db.$client.close();
    }
  }
});
