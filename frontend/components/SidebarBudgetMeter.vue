<template>
	<div class="flex items-start gap-1">
		<ShadPopover v-model:open="open">
			<ShadPopoverTrigger as-child>
				<button
					type="button"
					data-testid="budget-meter-trigger"
					class="min-w-0 flex-1 rounded-md text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
					@click.stop
				>
					<div class="mb-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
						<span class="truncate">{{ store.getTranslation('settings.tabs.budgets') }}</span>
						<span class="shrink-0 tabular-nums" :class="budgetStore.highestUsagePercent >= 90 ? 'text-destructive' : ''">
							{{ store.getTranslation('sidebar.budget.remaining', {amount: formatMoney(budgetStore.lowestRemaining ?? 0)}) }}
						</span>
					</div>
					<div class="h-1.5 rounded-full bg-muted">
						<div
							class="h-1.5 rounded-full transition-all"
							:class="budgetStore.highestUsagePercent >= 90 ? 'bg-destructive' : 'bg-primary'"
							:style="{width: `${budgetStore.highestUsagePercent}%`}"
						/>
					</div>
				</button>
			</ShadPopoverTrigger>
			<ShadPopoverContent side="top" align="start" class="w-80 p-3" data-testid="budget-meter-popover" @click.stop>
				<div class="mb-2.5 flex items-center justify-between gap-2">
					<span class="text-sm font-semibold text-foreground">{{ store.getTranslation('settings.budgets.active_budgets') }}</span>
					<NuxtLink
						to="/settings/usage"
						data-testid="budget-usage-link"
						class="inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-2 hover:underline"
						@click="open = false"
					>
						{{ store.getTranslation('settings.budgets.view_usage') }}
						<ArrowUpRight class="h-3 w-3" />
					</NuxtLink>
				</div>
				<ul class="max-h-64 space-y-2.5 overflow-y-auto">
					<li
						v-for="item in budgets"
						:key="item.assignment_id"
						data-testid="budget-popover-item"
						class="space-y-1.5 rounded-lg border border-border bg-card/60 p-2.5"
					>
						<div class="flex items-center justify-between gap-2">
							<span class="truncate text-xs font-medium text-foreground">{{ item.budget.name }}</span>
							<span
								class="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
								:class="item.on_exceed === 'block' ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground'"
							>
								{{ budgetOnExceedLabel(item.on_exceed) }}
							</span>
						</div>
						<div class="h-1.5 rounded-full bg-muted">
							<div
								class="h-1.5 rounded-full transition-all"
								:class="percentOf(item) >= 90 || item.exhausted ? 'bg-destructive' : 'bg-primary'"
								:style="{width: `${percentOf(item)}%`}"
							/>
						</div>
						<div class="flex items-center justify-between gap-2 text-[11px] tabular-nums text-muted-foreground">
							<span>{{ store.getTranslation('settings.budgets.spent_of', {spent: formatMoney(item.spent), amount: formatMoney(item.amount)}) }}</span>
							<span :class="Number(item.remaining) <= 0 ? 'text-destructive font-medium' : ''">
								{{ store.getTranslation('sidebar.budget.remaining', {amount: formatMoney(item.remaining)}) }}
							</span>
						</div>
						<p class="text-[11px] text-muted-foreground" data-testid="budget-popover-reset">
							{{ formatBudgetResetTime(item.resets_at, item.budget.reset_strategy) }}
						</p>
					</li>
				</ul>
			</ShadPopoverContent>
		</ShadPopover>

		<button
			type="button"
			class="mt-0.5 shrink-0 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
			data-testid="budget-pin-toggle"
			:title="store.getTranslation(budgetStore.pinned ? 'sidebar.budget.unpin' : 'sidebar.budget.pin')"
			:aria-label="store.getTranslation(budgetStore.pinned ? 'sidebar.budget.unpin' : 'sidebar.budget.pin')"
			:aria-pressed="budgetStore.pinned"
			@click.stop.prevent="budgetStore.togglePinned()"
		>
			<PinOff v-if="budgetStore.pinned" class="h-3.5 w-3.5" />
			<Pin v-else class="h-3.5 w-3.5" />
		</button>
	</div>
</template>

<script setup lang="ts">
import {ArrowUpRight, Pin, PinOff} from 'lucide-vue-next';
import {useMainStore} from '@/stores';
import {budgetOnExceedLabel, formatBudgetResetTime, useBudgetStore} from '@/stores/budgetStore';
import type {EffectiveBudget} from '~/types/budgets';

const store = useMainStore();
const budgetStore = useBudgetStore();
const open = ref(false);

const budgets = computed<EffectiveBudget[]>(() => budgetStore.myStatus?.budgets ?? []);

function percentOf(budget: EffectiveBudget): number {
	const amount = Number(budget.amount);
	return amount > 0 ? Math.min(100, Math.round((Number(budget.spent) / amount) * 100)) : 100;
}
</script>
