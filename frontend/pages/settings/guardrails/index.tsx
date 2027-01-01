import {Text} from 'nsh';
import {each} from '../../../lib/vue';
import SettingsPage from '../../../components/settings/SettingsPage';
import SettingsGuardDocumentCheck from '../../../components/settings/guard/DocumentCheck';
import SettingsGuardRuleList from '../../../components/settings/guard/RuleList';
import SettingsGuardTestPanel from '../../../components/settings/guard/TestPanel';
import SettingsGuardEventsTable from '../../../components/settings/guard/EventsTable';
import {ShadButton, ShadTabs, ShadTabsList, ShadTabsTrigger} from '../../../ui';
import {Plus} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {ADMIN_GUARD_EDIT, ADMIN_GUARD_EVENTS_VIEW, ADMIN_GUARD_TEST, ADMIN_GUARD_VIEW} from '../../../../legacy/types/generated/permissions';
import {useRoute, useRouter} from '../../../lib/nuxt';
import {computed, ref, watchEffect, watch} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

type GuardTab = 'rules' | 'test' | 'events';

export const meta: any = {titleKey: 'settings.tabs.guardrails', titleFallback: 'Guardrails'};

export default function PagesSettingsGuardrailsIndex(props: ComponentProps) {
	const TABS: GuardTab[] = ['rules', 'test', 'events'];

	const store = useMainStore();
	const route = useRoute();
	const router = useRouter();
	const t = (key: string) => store.getTranslation(`guard.settings.${key}`);

	const canEdit = computed(() => store.hasPermission(ADMIN_GUARD_EDIT));
	const tabs = computed<GuardTab[]>(() => {
		const visible: GuardTab[] = [];
		if (store.hasPermission(ADMIN_GUARD_VIEW)) visible.push('rules');
		if (store.hasPermission(ADMIN_GUARD_TEST)) visible.push('test');
		if (store.hasPermission(ADMIN_GUARD_EVENTS_VIEW)) visible.push('events');
		return visible;
	});

	const queryTab = route.query.tab as GuardTab | undefined;
	const currentTab = ref<GuardTab>(queryTab && TABS.includes(queryTab) ? queryTab : 'rules');
	watchEffect(() => {
		if (tabs.value.length > 0 && !tabs.value.includes(currentTab.value)) currentTab.value = tabs.value[0]!;
	});
	watch(currentTab, tab => router.replace({query: tab === tabs.value[0] ? {} : {tab}}));

	return (
		<SettingsPage
			title={t('title')}
			description={t('description')}
			actionsSlot={
				currentTab.value === 'rules' && canEdit.value
					? () => (
							<ShadButton
								testID='guard-rule-create'
								onClick={() => {
									router.push('/settings/guardrails/new');
								}}
							>
								<Plus class='h-4 w-4' />
								<Text class='shrink min-w-auto'>{t('create')}</Text>
							</ShadButton>
						)
					: undefined
			}
		>
			<If when={tabs.value.length > 1}>
				<ShadTabs
					class='mb-5 w-full'
					modelValue={currentTab.value}
					onUpdateModelValue={($value: any) => {
						currentTab.value = $value;
					}}
				>
					<ShadTabsList>
						<Each of={each(tabs.value)} key={tab => tab}>
							{tab => (
								<ShadTabsTrigger value={tab()} testID={`guard-tab-${tab()}`}>
									<Text class='shrink min-w-auto'>{t(`tabs.${tab()}`)}</Text>
								</ShadTabsTrigger>
							)}
						</Each>
					</ShadTabsList>
				</ShadTabs>
			</If>
			<If
				when={currentTab.value === 'rules'}
				else={
					<If
						when={currentTab.value === 'test'}
						else={
							<If when={currentTab.value === 'events'}>
								<SettingsGuardEventsTable />
							</If>
						}
					>
						<SettingsGuardTestPanel />
					</If>
				}
			>
				<SettingsGuardDocumentCheck />
				<SettingsGuardRuleList />
			</If>
		</SettingsPage>
	);
}
