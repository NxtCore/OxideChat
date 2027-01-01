import {View, Text, Scroll, windowSize} from 'nsh';
import {each, Dynamic} from '../lib/vue';
import {cx} from '../lib/utils';
import AreaHeader from '../components/AreaHeader';
import OpenSourceLinks from '../components/OpenSourceLinks';
import {ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectGroup, ShadSelectLabel, ShadSelectItem} from '../ui';
import {NuxtLink, NuxtPage} from '../lib/nuxt';
import {
	ADMIN_ANALYTICS_VIEW,
	ADMIN_BUDGETS_VIEW,
	ADMIN_CONFIG_VIEW,
	ADMIN_GUARD_EVENTS_VIEW,
	ADMIN_GUARD_TEST,
	ADMIN_GUARD_VIEW,
	ADMIN_I18N_VIEW,
	ADMIN_NOTICES_VIEW,
	ADMIN_PRESETS_VIEW,
	ADMIN_PROVIDERS_VIEW,
	ADMIN_RAG_EDIT,
	ADMIN_RAG_VIEW,
	ADMIN_ROLES_VIEW,
	ADMIN_SCIM_EDIT,
	ADMIN_TEAMS_VIEW,
	ADMIN_TOOLS_VIEW,
	ADMIN_USERS_VIEW,
	SETTINGS_APPEARANCE_EDIT,
	SETTINGS_KNOWLEDGE_EDIT,
	SETTINGS_PRESETS_EDIT,
	SETTINGS_SESSIONS_VIEW,
} from '../../legacy/types/generated/permissions';
import {
	Bell,
	Activity,
	User,
	Cpu,
	Bot,
	Package,
	Palette,
	Users,
	Network,
	CreditCard,
	BarChart3,
	FileText,
	SlidersHorizontal,
	Languages,
	MonitorSmartphone,
	Shield,
	Wand2,
	Swords,
	BookOpen,
	ShieldAlert,
	RefreshCw,
} from '../lib/icons';
import {useMainStore} from '../stores';
import {useRoute, useRouter} from '../lib/nuxt';
import {computed, onMounted} from '../lib/vue';
import type {ComponentProps} from '../lib/vue';
import {screenHeight} from '../lib/screen';

export const meta: any = {
	layout: 'settings',
	titleKey: 'settings.title',
	titleFallback: 'Settings',
};

export default function PagesSettings(props: ComponentProps) {
	const store = useMainStore();
	const route = useRoute();
	const router = useRouter();

	const groups = [
		{
			id: 'account',
			label: 'settings.groups.account',
			tabs: [
				{id: 'profile', label: 'settings.tabs.profile', icon: User, permission: 'settings.profile.view'},
				{id: 'usage', label: 'settings.analytics.my_usage', icon: Activity, permission: 'settings.profile.view'},
				{id: 'presets', label: 'settings.tabs.presets', icon: Wand2, permission: [SETTINGS_PRESETS_EDIT, ADMIN_PRESETS_VIEW]},
				{id: 'arenas', label: 'settings.tabs.arenas', icon: Swords, permission: [SETTINGS_PRESETS_EDIT, ADMIN_PRESETS_VIEW]},
				{
					id: 'knowledge',
					label: 'settings.tabs.knowledge',
					icon: BookOpen,
					permission: [SETTINGS_KNOWLEDGE_EDIT, ADMIN_RAG_VIEW, ADMIN_RAG_EDIT],
					visible: () => Boolean(store.base?.rag?.enabled),
				},
				{id: 'appearance', label: 'settings.tabs.appearance', icon: Palette, permission: SETTINGS_APPEARANCE_EDIT},
				{id: 'sessions', label: 'settings.tabs.sessions', icon: MonitorSmartphone, permission: SETTINGS_SESSIONS_VIEW},
			],
		},
		{
			id: 'ai',
			label: 'settings.groups.ai',
			tabs: [
				{id: 'providers', label: 'settings.tabs.providers', icon: Cpu, permission: ADMIN_PROVIDERS_VIEW},
				{id: 'models', label: 'settings.tabs.models', icon: Bot, permission: ADMIN_PROVIDERS_VIEW},
				{id: 'tools', label: 'settings.tabs.tools', icon: Package, permission: [ADMIN_TOOLS_VIEW, ADMIN_RAG_VIEW, ADMIN_RAG_EDIT]},
				{id: 'notices', label: 'settings.tabs.notices', icon: Bell, permission: ADMIN_NOTICES_VIEW},
				{id: 'guardrails', label: 'settings.tabs.guardrails', icon: ShieldAlert, permission: [ADMIN_GUARD_VIEW, ADMIN_GUARD_TEST, ADMIN_GUARD_EVENTS_VIEW]},
			],
		},
		{
			id: 'access',
			label: 'settings.groups.access',
			tabs: [
				{id: 'users', label: 'settings.tabs.admin_users', icon: Users, permission: ADMIN_USERS_VIEW},
				{id: 'roles', label: 'settings.tabs.roles', icon: Shield, permission: ADMIN_ROLES_VIEW},
				{id: 'teams', label: 'settings.tabs.teams', icon: Network, permission: ADMIN_TEAMS_VIEW},
				{id: 'budgets', label: 'settings.tabs.budgets', icon: CreditCard, permission: ADMIN_BUDGETS_VIEW},
				{id: 'scim', label: 'settings.tabs.scim', icon: RefreshCw, permission: ADMIN_SCIM_EDIT},
			],
		},
		{
			id: 'operations',
			label: 'settings.groups.operations',
			tabs: [
				{id: 'analytics', label: 'settings.tabs.analytics', icon: BarChart3, permission: ADMIN_ANALYTICS_VIEW},
				{id: 'translations', label: 'settings.tabs.translations', icon: Languages, permission: ADMIN_I18N_VIEW},
				{id: 'admin-config', label: 'settings.tabs.admin_config', icon: SlidersHorizontal, permission: ADMIN_CONFIG_VIEW},
				{id: 'config-file', label: 'settings.tabs.config_file', icon: FileText, permission: ADMIN_CONFIG_VIEW},
			],
		},
	];

	const visibleGroups = computed(() =>
		groups
			.map(group => ({...group, tabs: group.tabs.filter(tab => tab.visible?.() || [tab.permission].flat().some(permission => store.hasPermission(permission)))}))
			.filter(group => group.tabs.length > 0)
	);

	const activeTab = computed(() => {
		const path = route.path;
		const match = path.match(/\/settings\/([^\/]+)/);
		return match ? match[1] : 'profile';
	});

	function goBack() {
		const returnPath = store.settingsReturnPath;
		store.settingsReturnPath = '/';
		router.push(returnPath === '/' || returnPath.startsWith('/chats/') ? returnPath : '/');
	}

	onMounted(() => {
		if (route.path === '/settings' || route.path === '/settings/') {
			router.replace('/settings/profile');
		}
	});

	return (
		<View
			style={windowSize().width < 1024 ? {minHeight: screenHeight()} : undefined}
			class={cx(
				'shrink min-w-auto block min-h-screen bg-background text-foreground selection:bg-primary/20 font-sans lg:flex lg:h-[calc(100dvh-3rem)] lg:min-h-0 lg:flex-col'
			)}
		>
			<View class={cx('shrink block container mx-auto lg:flex lg:min-h-0 lg:flex-1 lg:flex-col')}>
				<AreaHeader
					title={store.getTranslation('settings.title')}
					description={store.getTranslation('settings.description')}
					backLabel={store.getTranslation('settings.back')}
					onBack={goBack}
				/>
				<View class='shrink grid w-full grid-cols-1 gap-4 lg:gap-8 lg:min-h-0 lg:flex-1 lg:grid-cols-4 lg:grid-rows-[minmax(0,1fr)]'>
					<Scroll keyboardShouldPersistTaps='handled' class='w-full shrink-0 max-lg:px-3 lg:w-64' contentClass='block lg:pr-2' web={{element: 'aside'}}>
						<ShadSelect modelValue={activeTab.value} onUpdateModelValue={tab => router.push(`/settings/${tab}`)}>
							<ShadSelectTrigger class='w-full lg:hidden' testID='settings-nav-mobile' accessibilityLabel={store.getTranslation('settings.title')}>
								<ShadSelectValue />
							</ShadSelectTrigger>
							<ShadSelectContent>
								<Each of={each(visibleGroups.value)} key={group => group.id}>
									{group => (
										<ShadSelectGroup>
											<ShadSelectLabel>
												<Text>{store.getTranslation(group().label)}</Text>
											</ShadSelectLabel>
											<Each of={each(group().tabs)} key={tab => tab.id}>
												{tab => (
													<ShadSelectItem value={tab().id}>
														<Dynamic class='h-4 w-4' is={tab().icon} />
														<Text>{store.getTranslation(tab().label)}</Text>
													</ShadSelectItem>
												)}
											</Each>
										</ShadSelectGroup>
									)}
								</Each>
							</ShadSelectContent>
						</ShadSelect>
						<View class='hidden space-y-5 lg:block' accessibilityLabel={store.getTranslation('settings.title')} web={{element: 'nav'}}>
							<Each of={each(visibleGroups.value)} key={group => group.id}>
								{group => (
									<View class='block space-y-1' testID={`settings-nav-${group().id}`}>
										<Text class='px-3 pb-1 text-xs font-medium text-muted-foreground' web={{element: 'p'}}>
											{store.getTranslation(group().label)}
										</Text>
										<Each of={each(group().tabs)} key={tab => tab.id}>
											{tab => (
												<NuxtLink
													class={cx('flex items-center gap-3 px-3 py-2 rounded-lg text-[15px] transition-all duration-200 focus-ring-visible', [
														activeTab.value === tab().id
															? 'text-foreground font-medium bg-accent'
															: 'text-muted-foreground hover:text-foreground hover:bg-accent/50',
													])}
													to={`/settings/${tab().id}`}
													aria-current={activeTab.value === tab().id ? 'page' : undefined}
												>
													<Dynamic
														class={cx('h-4 w-4', activeTab.value === tab().id ? 'text-foreground' : 'text-muted-foreground')}
														is={tab().icon}
														accessibilityElementsHidden
													/>
													<Text>{store.getTranslation(tab().label)}</Text>
												</NuxtLink>
											)}
										</Each>
									</View>
								)}
							</Each>
						</View>
						<OpenSourceLinks class='mt-8 hidden px-3 lg:block' />
					</Scroll>
					<Scroll
						keyboardShouldPersistTaps='handled'
						class={cx("col-span-3 min-w-0 flex-1 [&:has([data-testid='settings-save-bar'])]:scroll-pad-save-bar")}
						contentClass='block'
						web={{element: 'main'}}
					>
						<View class={cx('flex flex-col animate-in fade-in slide-in-from-bottom-2 duration-300 lg:min-h-full')}>
							<NuxtPage />
						</View>
					</Scroll>
				</View>
			</View>
		</View>
	);
}
