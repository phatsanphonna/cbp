export type Lock = { acquire(): Promise<boolean>; release(): Promise<unknown> };

// Session advisory lock on a dedicated connection: a pooled client could unlock on a different session.
export function advisoryLock(client: Bun.SQL, name: string): Lock {
  const key = `cbp:${name}`;
  return {
    acquire: async () => {
      const [row] = await client`select pg_try_advisory_lock(hashtext(${key})) as held`;
      return row.held === true;
    },
    release: () => client`select pg_advisory_unlock(hashtext(${key}))`,
  };
}

// Runs task only when this process takes the lock, so one web replica does the work. Returns whether it ran.
export async function runLocked(lock: Lock, task: () => Promise<unknown>) {
  if (!(await lock.acquire())) return false;
  try {
    await task();
  } finally {
    await lock.release();
  }
  return true;
}
