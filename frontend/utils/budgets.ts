import type {EffectiveBudget} from '../types/budgets';

export function budgetUsagePercent(spent: string | number, amount: string | number): number {
	const limit = Number(amount);
	if (limit <= 0) return 100;
	return Math.min(100, Math.max(0, Math.round((Number(spent) / limit) * 100)));
}

export function decidingBlockingBudget(budgets: EffectiveBudget[]): EffectiveBudget | null {
	let latest: EffectiveBudget | null = null;
	let latestMs = -Infinity;
	for (const budget of budgets) {
		if (!budget.exhausted || budget.on_exceed !== 'block') continue;
		const ms = budget.resets_at ? Date.parse(budget.resets_at) : NaN;
		if (!Number.isFinite(ms)) return budget;
		if (ms > latestMs) {
			latestMs = ms;
			latest = budget;
		}
	}
	return latest;
}

export function nextBudgetReset(budgets: EffectiveBudget[]): number | null {
	const resets = budgets.map(budget => Date.parse(budget.resets_at ?? '')).filter(Number.isFinite);
	return resets.length > 0 ? Math.min(...resets) : null;
}

export function mostUsedBudget(budgets: EffectiveBudget[]): EffectiveBudget | null {
	let most: EffectiveBudget | null = null;
	let highest = -Infinity;
	for (const budget of budgets) {
		const percent = budgetUsagePercent(budget.spent, budget.amount);
		if (percent > highest) {
			highest = percent;
			most = budget;
		}
	}
	return most;
}
