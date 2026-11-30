import { randomUUID } from 'node:crypto';

type TrustCheck = {
  checkId: string;
  endpoint: string;
  engine: string;
  fullchain: string;
};

const pending = new Map<
  string,
  { check: TrustCheck; finish: (error: string | null) => void }
>();

export function checkAgentTrust(
  { hostId, endpoint, engine, fullchain }: Omit<TrustCheck, 'checkId'> & { hostId: string },
) {
  if (pending.has(hostId)) return 'Another dry run is checking this host. Try again shortly.';
  return new Promise<string | null>((resolve) => {
    const timeout = setTimeout(() => {
      finish('Trust unverified. Check that the agent is online, updated, and polling for deployments.');
    }, 15_000);
    function finish(error: string | null) {
      clearTimeout(timeout);
      pending.delete(hostId);
      resolve(error);
    }
    pending.set(hostId, { check: { checkId: randomUUID(), endpoint, engine, fullchain }, finish });
  });
}

const started = new Map<string, { userId: string; result: Promise<string | null> }>();

// Starts a check whose result the same user can stream once, within a minute of it finishing.
export function startAgentTrust(userId: string, target: Parameters<typeof checkAgentTrust>[0]) {
  const id = randomUUID();
  const result = Promise.resolve(checkAgentTrust(target));
  started.set(id, { userId, result });
  void result.then(() => setTimeout(() => started.delete(id), 60_000).unref());
  return id;
}

export function takeTrustResult(userId: string, id: string) {
  const entry = started.get(id);
  if (entry?.userId !== userId) return undefined;
  started.delete(id);
  return entry.result;
}

export function pendingTrustCheck(hostId: string) {
  return pending.get(hostId)?.check;
}

export function finishTrustCheck(hostId: string, checkId: string, error: string | null) {
  const entry = pending.get(hostId);
  if (entry?.check.checkId !== checkId) return false;
  entry.finish(error);
  return true;
}
