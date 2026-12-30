import {expect, test} from 'bun:test';
import {formatHours, formatTimeUntil} from './duration';

test('formatHours uses whole days above one day', () => {
	expect(formatHours(1)).toBe('1 hour');
	expect(formatHours(24)).toBe('24 hours');
	expect(formatHours(36)).toBe('36 hours');
	expect(formatHours(720)).toBe('30 days');
	expect(formatHours(48, 'de')).toBe('2 Tage');
});

test('formatTimeUntil picks the unit by distance', () => {
	const now = Date.parse('2026-12-24T12:00:00Z');
	expect(formatTimeUntil('2026-12-25T11:59:30Z', now)).toBe('in 24 hours');
	expect(formatTimeUntil('2026-12-24T12:59:00Z', now)).toBe('in 59 minutes');
	expect(formatTimeUntil('2026-12-24T13:00:00Z', now)).toBe('in 1 hour');
	expect(formatTimeUntil('2027-01-23T12:00:00Z', now)).toBe('in 30 days');
	expect(formatTimeUntil('2026-12-24T11:00:00Z', now)).toBe('in 1 minute');
	expect(formatTimeUntil('2026-12-26T12:00:00Z', now, 'de')).toBe('in 2 Tagen');
});
