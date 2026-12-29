import LiveAnnouncer from './components/LiveAnnouncer';
import {ShadTooltipProvider} from './ui';
import {Text, View} from 'nsh';
import {HtmlButton} from './ui/html';
import {window} from './lib/browser';
import {shellText} from './lib/shell-text';
import {NuxtLayout, NuxtPage, routeLoadFailed} from './lib/nuxt';
import {useMainStore} from './stores';
import {useRoute, useHead} from './lib/nuxt';
import {computed} from './lib/vue';
import type {ComponentProps} from './lib/vue';

export default function App(props: ComponentProps) {
	const store = useMainStore();
	const route = useRoute();

	const routeTitle = computed(() => {
		const titleKey = typeof route.meta.titleKey === 'string' ? route.meta.titleKey : '';
		const titleFallback = typeof route.meta.titleFallback === 'string' ? route.meta.titleFallback : '';
		if (titleKey) {
			const translated = store.getTranslation(titleKey);
			if (translated && translated !== titleKey) return translated;
		}
		if (titleFallback) return titleFallback;
		const segments = route.path.split('/').filter(Boolean);
		const last = segments[segments.length - 1];
		if (!last) return store.appName || 'OxideChat';
		return last.replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
	});

	useHead({
		htmlAttrs: {
			lang: () => (store.base?.language === 'de' ? 'de' : 'en'),
		},
		link: () => (store.appIcon ? [{rel: 'icon', href: store.appIcon}] : []),
		title: () => routeTitle.value,
		titleTemplate: titleChunk => {
			const appName = store.appName || 'OxideChat';
			if (!titleChunk || titleChunk === appName) return appName;
			return `${titleChunk} - ${appName}`;
		},
	});

	return (
		<ShadTooltipProvider delayDuration={0}>
			<LiveAnnouncer />
			<If when={routeLoadFailed()}>
				<View class='flex min-h-screen items-center justify-center gap-4 p-6'>
					<Text role='alert'>{shellText('page_failed')}</Text>
					<HtmlButton class='rounded-md bg-primary px-4 py-2 text-primary-foreground' type='button' testID='page-reload' onClick={() => window.location.reload()}>
						<Text>{shellText('reload')}</Text>
					</HtmlButton>
				</View>
			</If>
			<NuxtLayout>
				<NuxtPage />
			</NuxtLayout>
		</ShadTooltipProvider>
	);
}
