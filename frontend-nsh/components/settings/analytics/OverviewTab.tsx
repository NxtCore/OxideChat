import {View, Text, Scroll} from 'nsh';
import {each} from '../../../lib/vue';
import {cx} from '../../../lib/utils';
import {Svg, WideScroll, svgClass} from '../../../ui/html';
import SettingsStackedAnalyticsChart from '../StackedAnalyticsChart';
import SettingsTokenAreaChart from '../TokenAreaChart';
import SettingsRequestVolumeBarChart from '../RequestVolumeBarChart';
import {TrendingUp, TrendingDown, KeyRound} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import type {AnalyticsRow, ApiKeyAnalyticsRow} from '../../../../frontend/types/budgets';
import {computed} from '../../../lib/vue';
import {sparklinePath, formatNumber, tokenTotal, formatTokens, apiKeyLabel, ANALYTICS_COLORS} from '../../../utils/analytics';
import {formatCost} from '../../../utils/format';
import type {ComponentProps} from '../../../lib/vue';

export default function SettingsAnalyticsOverviewTab(
	props: {
		isAdmin: boolean;
		byModel: AnalyticsRow[];
		byDay: AnalyticsRow[];
		byUser: AnalyticsRow[];
		byApiKey: ApiKeyAnalyticsRow[];
		stacked: {data: Record<string, any>[]; categories: Record<string, {name: string; color: string}>};
		totalCost: number;
		dayCount: number;
	} & ComponentProps
) {
	const store = useMainStore();

	const costChange = computed(() => {
		const days = props.byDay;
		if (days.length < 2) return null;
		const mid = Math.floor(days.length / 2);
		const firstHalf = days.slice(0, mid).reduce((s, r) => s + Number(r.cost_total), 0);
		const secondHalf = days.slice(mid).reduce((s, r) => s + Number(r.cost_total), 0);
		if (firstHalf === 0) return null;
		return ((secondHalf - firstHalf) / firstHalf) * 100;
	});

	const kpis = computed(() => {
		const costPath = sparklinePath(props.byDay.map(r => Number(r.cost_total)));
		return [
			{label: 'total_cost', path: costPath, value: formatCost(props.totalCost), change: costChange.value},
			{
				label: 'requests',
				path: sparklinePath(props.byDay.map(r => r.request_count)),
				value: formatNumber(props.byModel.reduce((s, r) => s + r.request_count, 0)),
			},
			{
				label: 'total_tokens',
				path: sparklinePath(props.byDay.map(tokenTotal)),
				value: formatTokens(props.byModel.reduce((s, r) => s + tokenTotal(r), 0)),
			},
			{label: 'avg_cost', path: costPath, value: formatCost(props.totalCost / props.dayCount), dim: true, sub: 'settings.analytics.per_day'},
		];
	});

	const topCards = computed(() => [
		{
			title: 'settings.analytics.top_api_keys',
			isKey: true,
			rows: props.byApiKey
				.slice(0, 8)
				.map(r => ({key: r.id ?? 'unknown', label: apiKeyLabel(r), requests: r.request_count, tokens: tokenTotal(r), cost: Number(r.cost_total)})),
		},
		{
			title: 'settings.analytics.top_users',
			isKey: false,
			rows: props.byUser
				.slice(0, 8)
				.map(r => ({key: r.id ?? r.label, label: r.label, requests: r.request_count, tokens: tokenTotal(r), cost: Number(r.cost_total)})),
		},
	]);

	const tokenAreaData = computed(() =>
		props.byDay.map(r => ({
			day: r.label,
			input: r.input_tokens,
			output: r.output_tokens,
			reasoning: r.reasoning_tokens,
		}))
	);

	const tokenAreaCategories = {
		input: {name: 'Input', color: ANALYTICS_COLORS[0]!},
		output: {name: 'Output', color: ANALYTICS_COLORS[1]!},
		reasoning: {name: 'Reasoning', color: ANALYTICS_COLORS[2]!},
	};

	const requestVolumeData = computed(() => props.byModel.slice(0, 10).map(r => ({label: r.label, requests: r.request_count})));

	return (
		<View class='shrink min-w-auto block'>
			<View class='mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4'>
				<Each of={each(kpis.value)} key={kpi => kpi.label}>
					{kpi => (
						<View class='shrink block rounded-lg border border-border bg-card p-4'>
							<View class='flex items-start justify-between gap-2'>
								<Text class={cx('shrink min-w-auto text-xs text-muted-foreground uppercase tracking-wider')} web={{element: 'p'}}>
									{store.getTranslation(`settings.analytics.${kpi().label}`)}
								</Text>
								<Svg
									class='h-8 w-16 min-w-0 shrink'
									accessibilityElementsHidden
									markup={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 24"><path d="${kpi().path}" fill="none" stroke-width="1.5"${svgClass('stroke-primary')}${svgClass(kpi().dim && 'opacity-60')} stroke-linecap="round" stroke-linejoin="round"></path></svg>`}
								/>
							</View>
							<Text class='mt-1 text-2xl font-bold text-foreground tabular-nums' web={{element: 'p'}}>
								{kpi().value}
							</Text>
							<If when={kpi().change != null}>
								<View class={cx('mt-1 text-xs flex items-center gap-0.5', kpi().change <= 0 ? 'text-success' : 'text-destructive')} web={{element: 'p'}}>
									<If when={kpi().change >= 0} else={<TrendingDown class='h-3 w-3' />}>
										<TrendingUp class='h-3 w-3' />
									</If>
									<Text class='shrink min-w-auto'>
										{kpi().change >= 0 ? '+' : ''}
										{kpi().change.toFixed(1)}
										{'%'}
									</Text>
								</View>
							</If>
							<If when={kpi().sub}>
								<Text class='mt-1 text-xs text-muted-foreground' web={{element: 'p'}}>
									{store.getTranslation(kpi().sub)}
								</Text>
							</If>
						</View>
					)}
				</Each>
			</View>
			<If when={props.isAdmin}>
				<View class='mb-6 grid grid-cols-1 gap-4 xl:grid-cols-2'>
					<Each of={each(topCards.value)} key={card => card.title}>
						{card => (
							<View class='shrink block min-w-0 rounded-lg border border-border bg-card'>
								<View class='block border-b border-border px-4 py-3'>
									<Text class='text-sm font-semibold text-foreground' role='header' accessibilityLevel={3}>
										{store.getTranslation(card().title)}
									</Text>
								</View>
								<If
									when={card().rows.length}
									else={
										<Text class='py-8 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
											{store.getTranslation('settings.analytics.no_data')}
										</Text>
									}
								>
									<WideScroll contentClass='block'>
										<View class='block min-w-[25rem]'>
											<View class='grid grid-cols-[1.5rem_minmax(6rem,1fr)_4rem_4rem_5rem] items-center gap-2 border-b border-border/50 px-4 py-2 text-xs font-medium text-muted-foreground'>
												<Text class='shrink'>{'#'}</Text>
												<View class='shrink block' />
												<Text class='shrink text-right'>{store.getTranslation('settings.analytics.requests')}</Text>
												<Text class='shrink text-right'>{store.getTranslation('settings.analytics.total_tokens_short')}</Text>
												<Text class='shrink text-right'>{store.getTranslation('settings.analytics.cost')}</Text>
											</View>
											<Each of={each(card().rows)} key={(row, i) => row.key}>
												{(row, i) => (
													<View class='grid grid-cols-[1.5rem_minmax(6rem,1fr)_4rem_4rem_5rem] items-center gap-2 border-b border-border/50 px-4 py-2.5 text-sm last:border-0'>
														<Text class='shrink text-xs text-muted-foreground'>{i() + 1}</Text>
														<View class='shrink flex min-w-0 items-center gap-2'>
															<View class='flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium uppercase text-muted-foreground'>
																<If when={card().isKey} else={<Text class='shrink min-w-auto'>{(row().label || '?').slice(0, 1)}</Text>}>
																	<KeyRound class='h-3 w-3' />
																</If>
															</View>
															<Text class='shrink truncate font-medium'>{row().label || '–'}</Text>
														</View>
														<Text class='shrink text-right text-xs text-muted-foreground whitespace-nowrap'>
															{formatNumber(row().requests)}
														</Text>
														<Text class='shrink text-right text-xs text-muted-foreground whitespace-nowrap'>
															{formatTokens(row().tokens)}
														</Text>
														<Text class='shrink text-right font-medium text-foreground whitespace-nowrap'>{formatCost(row().cost)}</Text>
													</View>
												)}
											</Each>
										</View>
									</WideScroll>
								</If>
							</View>
						)}
					</Each>
				</View>
			</If>
			<If when={props.stacked.data.length}>
				<View class='block mb-6 rounded-lg border border-border bg-card p-4'>
					<Text class='mb-4 text-sm font-semibold text-foreground' role='header' accessibilityLevel={3}>
						{store.getTranslation('settings.analytics.usage_by_model')}
					</Text>
					<SettingsStackedAnalyticsChart data={props.stacked.data} categories={props.stacked.categories} formatValue={formatCost} />
				</View>
			</If>
			<View class={cx('mb-6 grid grid-cols-1 gap-4 xl:grid-cols-2 [&>*]:min-w-0')}>
				<If when={props.byDay.length}>
					<View class='shrink block rounded-lg border border-border bg-card p-4'>
						<Text class='mb-4 text-sm font-semibold text-foreground' role='header' accessibilityLevel={3}>
							{store.getTranslation('settings.analytics.token_split')}
						</Text>
						<SettingsTokenAreaChart data={tokenAreaData.value} categories={tokenAreaCategories} />
					</View>
				</If>
				<View class='shrink block rounded-lg border border-border bg-card p-4'>
					<Text class='mb-4 text-sm font-semibold text-foreground' role='header' accessibilityLevel={3}>
						{store.getTranslation('settings.analytics.request_volume')}
					</Text>
					<If
						when={props.byModel.length}
						else={
							<Text class='py-8 text-center text-sm text-muted-foreground' web={{element: 'p'}}>
								{store.getTranslation('settings.analytics.no_data')}
							</Text>
						}
					>
						<SettingsRequestVolumeBarChart data={requestVolumeData.value} />
					</If>
				</View>
			</View>
			<If when={props.byModel.length}>
				<View class='block mt-4 rounded-lg border border-border bg-card'>
					<View class='block border-b border-border px-4 py-3'>
						<Text class='text-sm font-semibold text-foreground' role='header' accessibilityLevel={3}>
							{store.getTranslation('settings.analytics.top_models')}
						</Text>
					</View>
					<WideScroll contentClass='block'>
						<View class='block min-w-[40rem]'>
							<View class='grid grid-cols-[1.5rem_minmax(10rem,1fr)_5rem_5rem_5rem_5rem_6rem] border-b border-border px-4 py-2 text-xs font-medium text-muted-foreground'>
								<Text class='shrink'>{'#'}</Text>
								<Text class='shrink'>{store.getTranslation('settings.analytics.label')}</Text>
								<Text class='shrink text-right'>{store.getTranslation('settings.analytics.requests')}</Text>
								<Text class='shrink text-right'>{store.getTranslation('settings.analytics.input')}</Text>
								<Text class='shrink text-right'>{store.getTranslation('settings.analytics.output')}</Text>
								<Text class='shrink text-right'>{store.getTranslation('settings.analytics.reasoning')}</Text>
								<Text class='shrink text-right'>{store.getTranslation('settings.analytics.cost')}</Text>
							</View>
							<Each of={each(props.byModel)} key={(row, i) => row.id ?? row.label}>
								{(row, i) => (
									<View class='grid grid-cols-[1.5rem_minmax(10rem,1fr)_5rem_5rem_5rem_5rem_6rem] items-center gap-1 border-b border-border/40 px-4 py-2.5 text-sm last:border-0'>
										<Text class='shrink text-xs text-muted-foreground'>{i() + 1}</Text>
										<Text class='shrink truncate font-medium'>{row().label || '–'}</Text>
										<Text class='shrink text-right text-xs text-muted-foreground whitespace-nowrap'>{formatNumber(row().request_count)}</Text>
										<Text class='shrink text-right text-xs text-muted-foreground'>{row().input_tokens.toLocaleString()}</Text>
										<Text class='shrink text-right text-xs text-muted-foreground'>{row().output_tokens.toLocaleString()}</Text>
										<Text class='shrink text-right text-xs text-muted-foreground'>{row().reasoning_tokens.toLocaleString()}</Text>
										<Text class='shrink text-right font-medium text-foreground whitespace-nowrap'>{formatCost(Number(row().cost_total))}</Text>
									</View>
								)}
							</Each>
						</View>
					</WideScroll>
				</View>
			</If>
		</View>
	);
}
