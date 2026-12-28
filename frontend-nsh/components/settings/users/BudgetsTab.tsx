import {View, Text} from 'nsh';
import {each, css} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import SettingsUsersSection from './Section';
import {NuxtLink} from '../../../lib/nuxt';
import {useMainStore} from '../../../stores';
import type {EffectiveBudget} from '../../../../frontend/types/budgets';
import type {UserTeamResponse} from '../../../../frontend/types/users';
import {formatMoney, formatDateTime} from '../../../utils/format';
import {budgetUsagePercent} from '../../../../frontend/utils/budgets';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsUsersBudgetsTab(props: {budgets: EffectiveBudget[]; teams: UserTeamResponse[]} & ComponentProps) {
	const store = useMainStore();
	const t = (key: string, args?: Record<string, string>) => store.getTranslation(`settings.user_detail.${key}`, args);

	function sourceOf(budget: EffectiveBudget): string {
		const team = props.teams.find(member => member.id === budget.team_id);
		return team ? t('budget_source_team', {team: team.name}) : t('budget_source_user');
	}

	return (
		<SettingsUsersSection
			classList={props.classList}
			title={t('budgets_title')}
			description={t('budgets_description')}
			to='/settings/budgets'
			linkLabel={t('manage_budgets')}
			emptyTitle={props.budgets.length ? undefined : t('budgets_empty')}
			emptyHint={t('budgets_empty_hint')}
			testId='user-budgets'
		>
			<View class='block overflow-hidden rounded-lg border border-border bg-card' web={{element: 'ul'}}>
				<Each of={each(props.budgets)} key={budget => budget.assignment_id}>
					{budget => (
						<View class='border-b border-border last:border-b-0 block' web={{element: 'li'}}>
							<NuxtLink
								class='block space-y-2 px-4 py-3 transition-colors hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none'
								to={`/settings/budgets?budget=${budget().budget.id}`}
								testID='user-budget'
							>
								<View class='flex flex-wrap items-center gap-x-3 gap-y-1'>
									<Text class='shrink truncate text-sm font-medium text-foreground'>{budget().budget.name}</Text>
									<Text class='shrink min-w-auto rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground'>
										{budget().budget.kind}
										{' · '}
										{budget().budget.interval}
									</Text>
									<If when={budget().exhausted}>
										<Text class='shrink min-w-auto rounded bg-destructive/10 px-1.5 py-0.5 text-xs text-destructive'>{t('budget_exhausted')}</Text>
									</If>
									<Text class='shrink min-w-auto ml-auto text-sm tabular-nums text-foreground' testID='user-budget-spend'>
										{t('budget_used', {spent: formatMoney(budget().spent), amount: formatMoney(budget().amount)})}
									</Text>
								</View>
								<View class='block h-1.5 rounded-full bg-muted' role='progressbar' accessibilityLabel={budget().budget.name}>
									<View
										class={cx(
											'block h-1.5 rounded-full',
											budgetUsagePercent(budget().spent, budget().amount) >= 90 ? 'bg-destructive' : 'bg-primary'
										)}
										style={css({width: `${budgetUsagePercent(budget().spent, budget().amount)}%`})}
									/>
								</View>
								<View class='flex flex-wrap justify-between gap-x-4 text-xs text-muted-foreground'>
									<Text class='shrink min-w-auto' testID='user-budget-source'>
										{sourceOf(budget())}
									</Text>
									<If when={budget().resets_at}>
										<Text class='shrink min-w-auto'>{t('budget_resets', {date: formatDateTime(budget().resets_at)})}</Text>
									</If>
								</View>
							</NuxtLink>
						</View>
					)}
				</Each>
			</View>
		</SettingsUsersSection>
	);
}
