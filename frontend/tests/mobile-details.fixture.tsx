import {mount, signal, Text, View} from 'nsh';
import {native, usePage} from '../lib/browser';
import {createStores} from '../lib/pinia';
import {useMainStore} from '../stores';
import {ANALYTICS_COLORS} from '../utils/analytics';
import MessageActions from '../components/chat/MessageActions';
import Profile from '../pages/settings/profile';
import DateFilter from '../components/settings/AnalyticsDateFilter';
import RequestChart from '../components/settings/RequestVolumeBarChart';
import TokenChart from '../components/settings/TokenAreaChart';
import StackedChart from '../components/settings/StackedAnalyticsChart';
import HorizontalChart from '../components/settings/HorizontalAnalyticsChart';

if (native) usePage(await (await import('../lib/page')).openPage());
createStores();
const store = useMainStore();
const copied = signal('');
store.copyToClipboard = async (value: string) => copied.set('copied ' + value);
store.auth.user = {username: 'Ada', email: 'ada@example.org', id: '550e8400-e29b-41d4-a716-446655440000'};
store.i18n.en = {
	settings: {
		analytics: {
			view_as_table: 'Als Tabelle anzeigen',
			view_as_chart: 'Als Diagramm anzeigen',
			period: 'Zeitraum',
			requests: 'Anfragen',
			preset_last_7d: 'Week',
			preset_last_30d: '30 days',
			preset_last_90d: '90 days',
			preset_this_month: 'Month',
			preset_last_month: 'Last month',
			preset_this_year: 'Year',
			custom_range: 'Custom',
		},
		profile: {name: 'Name', user_id: 'User ID', email: 'Email'},
	},
};
const page = signal('message');
const categories = {
	input: {name: 'Input', color: ANALYTICS_COLORS[0]},
	output: {name: 'Output', color: ANALYTICS_COLORS[1]},
	reasoning: {name: 'Reasoning', color: ANALYTICS_COLORS[2]},
};
const data = [{day: '2026-02-01', input: 171, output: 12, reasoning: 3}];
const message = {id: 'saved', content: 'Reply', usage_details: {output_tokens: 123}, cost_details: {}, created_at: new Date().toISOString()};
mount(() => (
	<View class='flex-1 p-4 text-base text-foreground tracking-normal'>
		<View class='flex gap-2'>
			<Text onPress={() => page.set('profile')}>Profile</Text>
			<Text onPress={() => page.set('calendar')}>Calendar</Text>
			<Text onPress={() => page.set('chart')}>Chart</Text>
		</View>
		<View class='flex gap-2'>
			<Text onPress={() => page.set('token')}>Token</Text>
			<Text onPress={() => page.set('stacked')}>Stacked</Text>
			<Text onPress={() => page.set('horizontal')}>Horizontal</Text>
		</View>
		<If when={page() === 'message'}>
			<MessageActions message={message} />
		</If>
		<If when={page() === 'profile'}>
			<Profile />
		</If>
		<Text>{copied()}</Text>
		<If when={page() === 'calendar'}>
			<DateFilter />
		</If>
		<If when={page() === 'chart'}>
			<RequestChart data={[{label: 'Period A', requests: 432}]} />
		</If>
		<If when={page() === 'token'}>
			<TokenChart data={data} categories={categories} />
		</If>
		<If when={page() === 'stacked'}>
			<StackedChart data={data} categories={categories} formatValue={String} />
		</If>
		<If when={page() === 'horizontal'}>
			<HorizontalChart rows={[{label: 'A & "B"', value: 171}]} valueLabel='Count' formatValue={String} />
		</If>
	</View>
));
