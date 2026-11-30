import { DATABASE_URL } from '$app/env/private';
import { openDatabase } from '@cbp/database';

let database: ReturnType<typeof openDatabase> | undefined;

// One connection only, so advisory locks are taken and released on the same session.
export const openLockConnection = () => new Bun.SQL({ url: DATABASE_URL, max: 1 });

export function getDatabase() {
  return (database ??= openDatabase(DATABASE_URL));
}
