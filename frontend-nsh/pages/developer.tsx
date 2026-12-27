import {View, Text, Scroll, windowSize} from 'nsh';
import {each, Dynamic} from '../lib/vue';
import {cx} from '../lib/utils';
import AreaHeader from '../components/AreaHeader';
import OpenSourceLinks from '../components/OpenSourceLinks';
import {ShadSelect, ShadSelectTrigger, ShadSelectValue, ShadSelectContent, ShadSelectItem} from '../ui';
import {NuxtLink, NuxtPage} from '../lib/nuxt';
import {ADMIN_DEVELOPER_VIEW} from '../../frontend/types/generated/permissions';
import {KeyRound, Link2, BarChart3, ScrollText, Bot, FlaskConical, Network, ShieldCheck} from '../lib/icons';
import {useMainStore} from '../stores';
import {useRoute, useRouter} from '../lib/nuxt';
import {computed, onMounted} from '../lib/vue';
import type {ComponentProps} from '../lib/vue';
import {screenHeight} from '../lib/screen';

export const meta: any = {
	layout: 'developer',
	titleKey: 'developer.title',
	titleFallback: 'Developer',
};

export default function PagesDeveloper(props: ComponentProps) {
	const store = useMainStore();
	const route = useRoute();
	const router = useRouter();

	const TABS = [
		{id: 'keys', label: 'developer.nav.keys', icon: KeyRound},
		{id: 'endpoints', label: 'developer.endpoints.title', icon: Link2},
		{id: 'usage', label: 'developer.nav.usage', icon: BarChart3},
		{id: 'logs', label: 'developer.nav.logs', icon: ScrollText},
		{id: 'models', label: 'developer.nav.models', icon: Bot},
		{id: 'playground', label: 'developer.nav.playground', icon: FlaskConical},
	];

	const tabs = computed(() =>
		store.hasPermission(ADMIN_DEVELOPER_VIEW)
			? [
					...TABS,
					{id: 'gateway-models', label: 'developer.nav.gateway_models', icon: Network},
					{id: 'gateway-admin', label: 'developer.nav.gateway_admin', icon: ShieldCheck},
				]
			: TABS
	);

	const activeTab = computed(() => route.path.match(/\/developer\/([^/]+)/)?.[1] ?? 'keys');

	function navigate(tab: unknown) {
		router.push(`/developer/${tab}`);
	}

	function goBack() {
		const returnPath = store.settingsReturnPath;
		store.settingsReturnPath = '/';
		router.push(returnPath === '/' || returnPath.startsWith('/chats/') ? returnPath : '/');
	}

	onMounted(() => {
		if (route.path === '/developer' || route.path === '/developer/') {
			router.replace('/developer/keys');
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
					title={store.getTranslation('developer.title')}
					description={store.getTranslation('developer.description')}
					backLabel={store.getTranslation('developer.back')}
					onBack={goBack}
				/>
				<View class='shrink grid w-full grid-cols-1 gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-4 lg:grid-rows-[minmax(0,1fr)] lg:gap-8'>
					<Scroll keyboardShouldPersistTaps='handled' class='w-full shrink-0 lg:w-64' contentClass='block lg:pr-2' web={{element: 'aside'}}>
						<ShadSelect modelValue={activeTab.value} onUpdateModelValue={navigate}>
							<ShadSelectTrigger class='w-full lg:hidden' testID='developer-nav-mobile' accessibilityLabel={store.getTranslation('developer.title')}>
								<ShadSelectValue />
							</ShadSelectTrigger>
							<ShadSelectContent>
								<Each of={each(tabs.value)} key={tab => tab.id}>
									{tab => (
										<ShadSelectItem value={tab().id}>
											<Text>{store.getTranslation(tab().label)}</Text>
										</ShadSelectItem>
									)}
								</Each>
							</ShadSelectContent>
						</ShadSelect>
						<View class='hidden lg:block lg:space-y-1' accessibilityLabel={store.getTranslation('developer.title')} web={{element: 'nav'}}>
							<Each of={each(tabs.value)} key={tab => tab.id}>
								{tab => (
									<NuxtLink
										class={cx(
											'flex shrink-0 items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2 text-[15px] transition-all duration-200 focus-ring-visible',
											activeTab.value === tab().id
												? 'bg-accent font-medium text-foreground'
												: 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
										)}
										to={`/developer/${tab().id}`}
										aria-current={activeTab.value === tab().id ? 'page' : undefined}
									>
										<Dynamic class='h-4 w-4' is={tab().icon} accessibilityElementsHidden />
										<Text>{store.getTranslation(tab().label)}</Text>
									</NuxtLink>
								)}
							</Each>
						</View>
						<OpenSourceLinks class='mt-8 hidden px-3 lg:block' />
					</Scroll>
					<Scroll
						keyboardShouldPersistTaps='handled'
						class={cx("shrink min-w-0 lg:col-span-3 [&:has([data-testid='settings-save-bar'])]:scroll-pad-save-bar")}
						contentClass='block lg:pr-2'
						web={{element: 'main'}}
					>
						<View class={cx('block animate-in fade-in slide-in-from-bottom-2 pb-2 duration-300')}>
							<NuxtPage />
						</View>
					</Scroll>
				</View>
			</View>
		</View>
	);
}
