import { describe, expect, test } from 'bun:test';
import { runLocked, type Lock } from './background-lock.js';

function fakeLock(available: boolean) {
  const calls: string[] = [];
  const lock: Lock = {
    acquire: async () => (calls.push('acquire'), available),
    release: async () => calls.push('release'),
  };
  return { lock, calls };
}

describe('runLocked', () => {
  test('runs the task and releases the lock', async () => {
    const { lock, calls } = fakeLock(true);
    let ran = false;
    expect(await runLocked(lock, async () => (ran = true))).toBe(true);
    expect(ran).toBe(true);
    expect(calls).toEqual(['acquire', 'release']);
  });

  test('skips the task when another replica holds the lock', async () => {
    const { lock, calls } = fakeLock(false);
    let ran = false;
    expect(await runLocked(lock, async () => (ran = true))).toBe(false);
    expect(ran).toBe(false);
    expect(calls).toEqual(['acquire']);
  });

  test('releases the lock when the task throws', async () => {
    const { lock, calls } = fakeLock(true);
    await expect(
      runLocked(lock, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(calls).toEqual(['acquire', 'release']);
  });
});
