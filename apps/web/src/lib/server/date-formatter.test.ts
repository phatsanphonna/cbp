import { expect, test } from 'bun:test';
import { relativeTime } from './date-formatter.js';

test('relativeTime picks the largest whole unit', () => {
  const now = Date.parse('2026-11-30T12:00:00Z');
  const ago = (seconds: number) => relativeTime(new Date(now - seconds * 1000), now);
  expect(ago(30)).toBe('just now');
  expect(ago(5 * 60)).toBe('5 minutes ago');
  expect(ago(119 * 60)).toBe('1 hour ago');
  expect(ago(36 * 3600)).toBe('yesterday');
  expect(ago(3 * 86_400)).toBe('3 days ago');
});
