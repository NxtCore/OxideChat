import {describe, expect, it} from 'bun:test';
import type {EffectiveBudget} from '../types/budgets';
import {budgetUsagePercent, decidingBlockingBudget, mostUsedBudget, nextBudgetReset} from './budgets';

function makeBudget(overrides: {resets_at?: string | null; on_exceed?: string; exhausted?: boolean; spent?: string; amount?: string} = {}): EffectiveBudget {
	return {
		budget: {reset_strategy: 'calendar'},
		amount: overrides.amount ?? '100',
		spent: overrides.spent ?? '0',
		resets_at: overrides.resets_at ?? null,
		on_exceed: overrides.on_exceed ?? 'block',
		exhausted: overrides.exhausted ?? true,
	} as unknown as EffectiveBudget;
}

describe('budgetUsagePercent', () => {
	it('rounds the spent share of the amount', () => {
		expect(budgetUsagePercent('7.5', '20')).toBe(38);
		expect(budgetUsagePercent(1, 4)).toBe(25);
	});

	it('is 100 when the amount is zero or negative', () => {
		expect(budgetUsagePercent('5', '0')).toBe(100);
		expect(budgetUsagePercent('5', '-10')).toBe(100);
	});

	it('clamps to 0..100', () => {
		expect(budgetUsagePercent('150', '100')).toBe(100);
		expect(budgetUsagePercent('-5', '100')).toBe(0);
	});
});

describe('decidingBlockingBudget', () => {
	it('picks the latest reset among several dated blocking budgets', () => {
		const earlier = makeBudget({resets_at: '2026-01-01T00:00:00Z'});
		const later = makeBudget({resets_at: '2026-02-01T00:00:00Z'});
		expect(decidingBlockingBudget([earlier, later])).toBe(later);
		expect(decidingBlockingBudget([later, earlier])).toBe(later);
	});

	it('picks a blocking budget without a parsable reset date over dated ones', () => {
		const dated = makeBudget({resets_at: '2026-02-01T00:00:00Z'});
		const rolling = makeBudget({resets_at: null});
		const unparsable = makeBudget({resets_at: 'not-a-date'});
		expect(decidingBlockingBudget([dated, rolling])).toBe(rolling);
		expect(decidingBlockingBudget([unparsable, dated])).toBe(unparsable);
	});

	it('returns null when no exhausted budget blocks', () => {
		const warn = makeBudget({on_exceed: 'warn', resets_at: '2026-01-01T00:00:00Z'});
		const fresh = makeBudget({exhausted: false, resets_at: '2026-01-01T00:00:00Z'});
		expect(decidingBlockingBudget([warn, fresh])).toBeNull();
		expect(decidingBlockingBudget([])).toBeNull();
	});
});

describe('mostUsedBudget', () => {
	it('picks the budget with the highest usage percent', () => {
		const low = makeBudget({spent: '10', amount: '100'});
		const high = makeBudget({spent: '95', amount: '100'});
		expect(mostUsedBudget([low, high])).toBe(high);
		expect(mostUsedBudget([high, low])).toBe(high);
		expect(mostUsedBudget([])).toBeNull();
	});
});

describe('nextBudgetReset', () => {
	it('is the earliest dated reset of any budget', () => {
		const later = makeBudget({resets_at: '2026-02-01T00:00:00Z'});
		const earlier = makeBudget({resets_at: '2026-01-01T00:00:00Z', exhausted: false});
		expect(nextBudgetReset([later, makeBudget(), earlier])).toBe(Date.parse('2026-01-01T00:00:00Z'));
	});

	it('is null without a dated reset', () => {
		expect(nextBudgetReset([])).toBeNull();
		expect(nextBudgetReset([makeBudget(), makeBudget({resets_at: 'not-a-date'})])).toBeNull();
	});
});
