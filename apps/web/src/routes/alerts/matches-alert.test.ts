import { expect, test } from 'bun:test';
import { matchesAlert, matchesAlertFilters } from './matches-alert.js';

test('severity and inclusive detection dates can be combined or left open', () => {
  const alert = { severity: 'Critical', detectedDate: '2026-11-30' };
  expect(matchesAlertFilters(alert, 'Critical', '2026-11-30', '2026-11-30')).toBe(true);
  expect(matchesAlertFilters(alert, 'all', '', '')).toBe(true);
  expect(matchesAlertFilters(alert, 'High', '', '')).toBe(false);
  expect(matchesAlertFilters(alert, 'all', '2026-12-01', '')).toBe(false);
  expect(matchesAlertFilters(alert, 'all', '', '2026-11-29')).toBe(false);
});

test('search matches alert text, target, or severity regardless of case', () => {
  const alert = { message: 'Certificate expires soon', target: 'edge.example', severity: 'High' };
  for (const query of [' EXPIRES ', 'EDGE', 'high', '']) {
    expect(matchesAlert(alert, query)).toBe(true);
  }
  expect(matchesAlert(alert, 'offline')).toBe(false);
});
