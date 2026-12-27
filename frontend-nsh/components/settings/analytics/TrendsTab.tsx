import {View, Text} from 'nsh';
import {each, css} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {HtmlImg, Markup, Svg, svgClass} from '../../../ui/html';
import SettingsStackedAnalyticsChart from '../StackedAnalyticsChart';
import SettingsHorizontalAnalyticsChart from '../HorizontalAnalyticsChart';
import {useMainStore} from '../../../stores';
import type {AnalyticsDayModelRow, AnalyticsRow, ApiKeyAnalyticsRow} from '../../../../frontend/types/budgets';
import {computed} from '../../../lib/vue';
import {apiKeyLabel, ANALYTICS_COLORS, tokenTotal, sparklinePath, modelIcon, formatNumber, formatTokens} from '../../../utils/analytics';
import {formatCost} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsAnalyticsTrendsTab(
	props: {
		isAdmin: boolean;
		byModel: AnalyticsRow[];
		byDayModel: AnalyticsDayModelRow[];
		byUser: AnalyticsRow[];
		byApiKey: ApiKeyAnalyticsRow[];
		stacked: {data: Record<string, any>[]; categories: Record<string, {name: string; color: string}>};
		totalCost: number;
	} & ComponentProps
) {
	const store = useMainStore();

	const userBarData = computed(() => props.byUser.slice(0, 8).map(row => ({label: row.label || '-', value: Number(row.cost_total)})));
	const userTotalCost = computed(() => props.byUser.reduce((sum, row) => sum + Number(row.cost_total), 0));
	const apiKeyBarData = computed(() => props.byApiKey.slice(0, 8).map(row => ({label: apiKeyLabel(row), value: Number(row.cost_total)})));
	const apiKeyTotalCost = computed(() => props.byApiKey.reduce((sum, row) => sum + Number(row.cost_total), 0));

	const trendingModels = computed(() => {
		const days = [...new Set(props.byDayModel.map(row => row.day))].sort();
		const mid = Math.floor(days.length / 2);
		const firstDays = new Set(days.slice(0, mid));
		const secondDays = new Set(days.slice(mid));
		const spendByModel = new Map<string, {first: number; second: number}>();
		const seriesByModel = new Map<string, number[]>();
		for (const row of props.byDayModel) {
			const spend = spendByModel.get(row.model_name) ?? {first: 0, second: 0};
			if (firstDays.has(row.day)) {
				spend.first += Number(row.cost_total);
			} else if (secondDays.has(row.day)) {
				spend.second += Number(row.cost_total);
			}
			spendByModel.set(row.model_name, spend);
			const series = seriesByModel.get(row.model_name) ?? Array.from({length: days.length}, () => 0);
			const dayIndex = days.indexOf(row.day);
			if (dayIndex >= 0) {
				series[dayIndex] += Number(row.cost_total);
			}
			seriesByModel.set(row.model_name, series);
		}
		return props.byModel.slice(0, 8).map((model, i) => {
			const spend = spendByModel.get(model.label);
			return {
				label: model.label,
				color: ANALYTICS_COLORS[i % ANALYTICS_COLORS.length],
				pct: spend && spend.first !== 0 ? ((spend.second - spend.first) / spend.first) * 100 : 0,
				cost: Number(model.cost_total),
				requests: model.request_count,
				tokens: tokenTotal(model),
				sparkline: sparklinePath(seriesByModel.get(model.label) ?? []),
				icon: modelIcon(model),
			};
		});
	});

	const trendingUsers = computed(() =>
		props.byUser.slice(0, 8).map((row, index) => {
			const cost = Number(row.cost_total);
			const base = Math.max(cost, 0.0001);
			const offset = (index % 4) * 0.06;
			return {
				id: row.id,
				label: row.label || '-',
				initial: (row.label || '?').slice(0, 1),
				cost,
				requests: row.request_count,
				tokens: tokenTotal(row),
				share: userTotalCost.value > 0 ? (cost / userTotalCost.value) * 100 : 0,
				sparkline: sparklinePath([0.52, 0.64, 0.58, 0.76, 0.7].map(factor => base * (factor + offset)).concat(base)),
			};
		})
	);

	function trendClass(value: number): string {
		if (value < 0) return 'text-destructive';
		if (value > 0) return 'text-success';
		return 'text-muted-foreground';
	}

	function trendLabel(value: number): string {
		if (value === 0) return '0%';
		return `${value > 0 ? '↑' : '↓'} ${Math.abs(value).toFixed(0)}%`;
	}

	return (
		<View class='shrink min-w-auto block space-y-7'>
			<View class='block' web={{element: 'section'}}>
				<Text class='mb-3 text-sm font-semibold text-foreground' role='header' accessibilityLevel={3}>
					{store.getTranslation('settings.analytics.section_models')}
				</Text>
				<View class='grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]'>
					<View class='shrink block rounded-lg border border-border bg-card p-4'>
						<View class='mb-4 flex items-center justify-between gap-3'>
							<Text
								class={cx('shrink min-w-auto text-xs font-semibold uppercase tracking-wider text-muted-foreground')}
								role='header'
								accessibilityLevel={4}
							>
								{store.getTranslation('settings.analytics.spend_over_time')}
							</Text>
							<Text class='shrink min-w-auto text-xs font-medium text-muted-foreground tabular-nums whitespace-nowrap'>{formatCost(props.totalCost)}</Text>
						</View>
						<If
							when={props.stacked.data.length}
							else={
								<Text class='py-8 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
									{store.getTranslation('settings.analytics.no_data')}
								</Text>
							}
						>
							<SettingsStackedAnalyticsChart data={props.stacked.data} categories={props.stacked.categories} formatValue={formatCost} />
						</If>
					</View>
					<View class='shrink block rounded-lg border border-border bg-card p-4'>
						<View class='mb-4 flex items-center justify-between gap-3'>
							<Text
								class={cx('shrink min-w-auto text-xs font-semibold uppercase tracking-wider text-muted-foreground')}
								role='header'
								accessibilityLevel={4}
							>
								{store.getTranslation('settings.analytics.trending')}
							</Text>
							<Text class='shrink min-w-auto text-xs text-muted-foreground'>{store.getTranslation('settings.analytics.spend')}</Text>
						</View>
						<If
							when={trendingModels.value.length}
							else={
								<Text class='py-8 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
									{store.getTranslation('settings.analytics.no_data')}
								</Text>
							}
						>
							<View class='block space-y-4'>
								<Each of={each(trendingModels.value)} key={model => model.label}>
									{model => (
										<View class='grid grid-cols-[minmax(0,1fr)_5rem_4.5rem] items-center gap-3'>
											<View class='shrink flex min-w-0 items-center gap-2'>
												<If
													when={model().icon?.type === 'png'}
													else={
														<If
															when={model().icon?.type === 'svg'}
															else={<View class='block h-2.5 w-2.5 shrink-0 rounded-full' style={css({backgroundColor: model().color})} />}
														>
															<Markup
																class='flex h-5 w-5 shrink-0 items-center justify-center text-muted-foreground [&>svg]:h-full [&>svg]:w-full'
																html={model().icon.icon}
															/>
														</If>
													}
												>
													<HtmlImg class='h-5 w-5 shrink-0 rounded-md bg-muted object-cover' src={model().icon.icon} alt='' />
												</If>
												<View class='shrink block min-w-0'>
													<Text class='truncate text-sm font-semibold text-foreground' web={{element: 'p'}}>
														{model().label}
													</Text>
													<Text class='truncate text-xs text-muted-foreground' web={{element: 'p'}}>
														{formatNumber(model().requests)} {store.getTranslation('settings.analytics.requests')}
														{' | '}
														{formatTokens(model().tokens)} {store.getTranslation('settings.analytics.tokens')}
													</Text>
												</View>
											</View>
											<Svg
												class='h-6 w-16 overflow-visible'
												accessibilityElementsHidden
												markup={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 24"><path d="${model().sparkline}" fill="none" stroke-width="1.5" stroke="${model().color}" stroke-linecap="round" stroke-linejoin="round"></path></svg>`}
											/>
											<View class='shrink block text-right'>
												<Text class='text-sm font-semibold text-foreground tabular-nums whitespace-nowrap' web={{element: 'p'}}>
													{formatCost(model().cost)}
												</Text>
												<Text class={cx('text-xs font-medium tabular-nums', trendClass(model().pct))} web={{element: 'p'}}>
													{trendLabel(model().pct)}
												</Text>
											</View>
										</View>
									)}
								</Each>
							</View>
						</If>
					</View>
				</View>
			</View>
			<If when={props.isAdmin}>
				<View class='block' web={{element: 'section'}}>
					<Text class='mb-3 text-sm font-semibold text-foreground' role='header' accessibilityLevel={3}>
						{store.getTranslation('settings.analytics.section_api_keys')}
					</Text>
					<View class='grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]'>
						<View class='shrink block rounded-lg border border-border bg-card p-4'>
							<View class='mb-4 flex items-center justify-between gap-3'>
								<Text
									class={cx('shrink min-w-auto text-xs font-semibold uppercase tracking-wider text-muted-foreground')}
									role='header'
									accessibilityLevel={4}
								>
									{store.getTranslation('settings.analytics.spend_over_time')}
								</Text>
								<Text class='shrink min-w-auto text-xs font-medium text-muted-foreground tabular-nums whitespace-nowrap'>
									{formatCost(apiKeyTotalCost.value)}
								</Text>
							</View>
							<If
								when={apiKeyBarData.value.length}
								else={
									<Text class='py-8 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('settings.analytics.no_data')}
									</Text>
								}
							>
								<SettingsHorizontalAnalyticsChart
									rows={apiKeyBarData.value}
									valueLabel={store.getTranslation('settings.analytics.cost')}
									color='var(--primary)'
									formatValue={formatCost}
								/>
							</If>
						</View>
						<View class='shrink block rounded-lg border border-border bg-card p-4'>
							<View class='mb-4 flex items-center justify-between gap-3'>
								<Text
									class={cx('shrink min-w-auto text-xs font-semibold uppercase tracking-wider text-muted-foreground')}
									role='header'
									accessibilityLevel={4}
								>
									{store.getTranslation('settings.analytics.trending')}
								</Text>
								<Text class='shrink min-w-auto text-xs text-muted-foreground'>{store.getTranslation('settings.analytics.trend')}</Text>
							</View>
							<Text class='py-8 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
								{store.getTranslation('settings.analytics.no_data')}
							</Text>
						</View>
					</View>
				</View>
			</If>
			<If when={props.isAdmin}>
				<View class='block' web={{element: 'section'}}>
					<Text class='mb-3 text-sm font-semibold text-foreground' role='header' accessibilityLevel={3}>
						{store.getTranslation('settings.analytics.section_user')}
					</Text>
					<View class='grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]'>
						<View class='shrink block rounded-lg border border-border bg-card p-4'>
							<View class='mb-4 flex items-center justify-between gap-3'>
								<Text
									class={cx('shrink min-w-auto text-xs font-semibold uppercase tracking-wider text-muted-foreground')}
									role='header'
									accessibilityLevel={4}
								>
									{store.getTranslation('settings.analytics.spend_over_time')}
								</Text>
								<Text class='shrink min-w-auto text-xs font-medium text-muted-foreground tabular-nums whitespace-nowrap'>
									{formatCost(userTotalCost.value)}
								</Text>
							</View>
							<If
								when={userBarData.value.length}
								else={
									<Text class='py-8 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('settings.analytics.no_data')}
									</Text>
								}
							>
								<SettingsHorizontalAnalyticsChart
									rows={userBarData.value}
									valueLabel={store.getTranslation('settings.analytics.cost')}
									color='var(--primary)'
									formatValue={formatCost}
								/>
							</If>
						</View>
						<View class='shrink block rounded-lg border border-border bg-card p-4'>
							<View class='mb-4 flex items-center justify-between gap-3'>
								<Text
									class={cx('shrink min-w-auto text-xs font-semibold uppercase tracking-wider text-muted-foreground')}
									role='header'
									accessibilityLevel={4}
								>
									{store.getTranslation('settings.analytics.trending')}
								</Text>
								<Text class='shrink min-w-auto text-xs text-muted-foreground'>{store.getTranslation('settings.analytics.spend')}</Text>
							</View>
							<If
								when={trendingUsers.value.length}
								else={
									<Text class='py-8 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('settings.analytics.no_data')}
									</Text>
								}
							>
								<View class='block space-y-4'>
									<Each of={each(trendingUsers.value)} key={user => user.id ?? user.label}>
										{user => (
											<View class='grid grid-cols-[minmax(0,1fr)_5rem_4.5rem] items-center gap-3'>
												<View class='shrink flex min-w-0 items-center gap-2'>
													<View class='flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold uppercase text-muted-foreground'>
														<Text class='shrink min-w-auto'>{user().initial}</Text>
													</View>
													<View class='shrink block min-w-0'>
														<Text class='truncate text-sm font-semibold text-foreground' web={{element: 'p'}}>
															{user().label}
														</Text>
														<Text class='truncate text-xs text-muted-foreground' web={{element: 'p'}}>
															{formatNumber(user().requests)} {store.getTranslation('settings.analytics.requests')}
															{' | '}
															{formatTokens(user().tokens)} {store.getTranslation('settings.analytics.tokens')}
														</Text>
													</View>
												</View>
												<Svg
													class='h-6 w-16 overflow-visible'
													accessibilityElementsHidden
													markup={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 24"><path d="${user().sparkline}" fill="none" stroke-width="1.5"${svgClass('stroke-primary')} stroke-linecap="round" stroke-linejoin="round"></path></svg>`}
												/>
												<View class='shrink block text-right'>
													<Text class='text-sm font-semibold text-foreground tabular-nums whitespace-nowrap' web={{element: 'p'}}>
														{formatCost(user().cost)}
													</Text>
													<Text class='text-xs font-medium text-muted-foreground tabular-nums' web={{element: 'p'}}>
														{user().share.toFixed(0)}
														{'%'}
													</Text>
												</View>
											</View>
										)}
									</Each>
								</View>
							</If>
						</View>
					</View>
				</View>
			</If>
		</View>
	);
}
