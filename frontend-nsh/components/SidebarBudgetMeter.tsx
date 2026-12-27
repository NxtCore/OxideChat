import {View, Text, Scroll} from 'nsh';
import {each} from '../lib/vue';
import {cx} from '../lib/utils';
import {HtmlButton} from '../ui/html';
import {ShadPopover, ShadPopoverTrigger, ShadProgressBar, ShadPopoverContent} from '../ui';
import {NuxtLink} from '../lib/nuxt';
import {ArrowUpRight, Pin, PinOff} from '../lib/icons';
import {useMainStore} from '../stores';
import {budgetOnExceedLabel, formatBudgetResetTime, useBudgetStore} from '../stores/budgetStore';
import type {EffectiveBudget} from '../../frontend/types/budgets';
import {ref, computed} from '../lib/vue';
import {formatMoney} from '../utils/format';
import {budgetUsagePercent} from '../../frontend/utils/budgets';
import type {ComponentProps} from '../lib/vue';

export default function SidebarBudgetMeter(props: ComponentProps) {
	const store = useMainStore();
	const budgetStore = useBudgetStore();
	const open = ref(false);

	const budgets = computed<EffectiveBudget[]>(() => budgetStore.myStatus?.budgets ?? []);

	return (
		<View class={cx('shrink min-w-auto flex items-start gap-1', props.class)} testID={props.testID}>
			<ShadPopover
				open={open.value}
				onUpdateOpen={($value: any) => {
					open.value = $value;
				}}
			>
				<ShadPopoverTrigger asChild>
					<HtmlButton
						class='min-w-0 flex-1 rounded-md text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
						type='button'
						testID='budget-meter-trigger'
						onClick={() => {}}
					>
						<View class='mb-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground'>
							<Text class='shrink truncate'>{store.getTranslation('settings.tabs.budgets')}</Text>
							<Text class={cx('min-w-auto shrink-0 tabular-nums', budgetStore.highestUsagePercent >= 90 ? 'text-destructive' : '')}>
								{store.getTranslation('sidebar.budget.remaining', {amount: formatMoney(budgetStore.lowestRemaining ?? 0)})}
							</Text>
						</View>
						<ShadProgressBar
							value={budgetStore.highestUsagePercent}
							label={store.getTranslation('settings.tabs.budgets')}
							valueText={`${Math.round(budgetStore.highestUsagePercent)}%`}
							barClass={budgetStore.highestUsagePercent >= 90 ? 'bg-destructive' : 'bg-primary'}
						/>
					</HtmlButton>
				</ShadPopoverTrigger>
				<ShadPopoverContent class='w-80 p-3' side='top' align='start' testID='budget-meter-popover' onClick={() => {}}>
					<View class='mb-2.5 flex items-center justify-between gap-2'>
						<Text class='shrink min-w-auto text-sm font-semibold text-foreground'>{store.getTranslation('settings.budgets.active_budgets')}</Text>
						<NuxtLink
							class='inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-2 hover:underline'
							to='/settings/usage'
							testID='budget-usage-link'
							onClick={() => {
								open.value = false;
							}}
						>
							<Text>{store.getTranslation('settings.budgets.view_usage')}</Text>
							<ArrowUpRight class='h-3 w-3' accessibilityElementsHidden />
						</NuxtLink>
					</View>
					<Scroll keyboardShouldPersistTaps='handled' class='max-h-64' contentClass='block space-y-2.5' web={{element: 'ul'}}>
						<Each of={each(budgets.value)} key={item => item.assignment_id}>
							{item => (
								<View class='block space-y-1.5 rounded-lg border border-border bg-card/60 p-2.5' testID='budget-popover-item' web={{element: 'li'}}>
									<View class='flex items-center justify-between gap-2'>
										<Text class='shrink truncate text-xs font-medium text-foreground'>{item().budget.name}</Text>
										<Text
											class={cx(
												'min-w-auto shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium',
												item().on_exceed === 'block' ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground'
											)}
										>
											{budgetOnExceedLabel(item().on_exceed)}
										</Text>
									</View>
									<ShadProgressBar
										value={budgetUsagePercent(item().spent, item().amount)}
										label={item().budget.name}
										valueText={`${budgetUsagePercent(item().spent, item().amount)}%`}
										barClass={budgetUsagePercent(item().spent, item().amount) >= 90 || item().exhausted ? 'bg-destructive' : 'bg-primary'}
									/>
									<View class='flex items-center justify-between gap-2 text-[11px] tabular-nums text-muted-foreground'>
										<Text class='shrink min-w-auto'>
											{store.getTranslation('settings.budgets.spent_of', {spent: formatMoney(item().spent), amount: formatMoney(item().amount)})}
										</Text>
										<Text class={cx('shrink min-w-auto', Number(item().remaining) <= 0 ? 'text-destructive font-medium' : '')}>
											{store.getTranslation('sidebar.budget.remaining', {amount: formatMoney(item().remaining)})}
										</Text>
									</View>
									<Text class='text-[11px] text-muted-foreground' testID='budget-popover-reset' web={{element: 'p'}}>
										{formatBudgetResetTime(item().resets_at, item().budget.reset_strategy)}
									</Text>
								</View>
							)}
						</Each>
					</Scroll>
				</ShadPopoverContent>
			</ShadPopover>
			<HtmlButton
				class='inline-flex size-6 min-h-6 min-w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
				type='button'
				testID='budget-pin-toggle'
				accessibilityHint={store.getTranslation(budgetStore.pinned ? 'sidebar.budget.unpin' : 'sidebar.budget.pin')}
				accessibilityLabel={store.getTranslation(budgetStore.pinned ? 'sidebar.budget.unpin' : 'sidebar.budget.pin')}
				onClick={() => {
					budgetStore.togglePinned();
				}}
				accessibilityState={{pressed: budgetStore.pinned}}
			>
				<If when={budgetStore.pinned} else={<Pin class='h-3.5 w-3.5' accessibilityElementsHidden />}>
					<PinOff class='h-3.5 w-3.5' accessibilityElementsHidden />
				</If>
			</HtmlButton>
		</View>
	);
}
