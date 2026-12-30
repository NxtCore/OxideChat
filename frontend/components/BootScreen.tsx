import {cx} from '../lib/utils';
import {native, navigator} from '../lib/browser';
import {changeServer} from '../lib/change-server';
import {appText} from '../lib/app-text';
import {View, Text} from 'nsh';
import {Svg, HtmlButton} from '../ui/html';
import {useMainStore} from '../stores';
import {useLiveAnnouncer} from '../composables/useLiveAnnouncer';
import {computed, watch} from '../lib/vue';
import type {ComponentProps} from '../lib/vue';
import {screenHeight} from '../lib/screen';

export default function BootScreen(props: ComponentProps) {
	const store = useMainStore();
	const {announce} = useLiveAnnouncer();

	const STRINGS: Record<string, Record<string, string>> = {
		en: {
			booting: 'Loading…',
			server_starting: 'Server is starting up, please wait…',
			attempt: 'Attempt {n}',
			retry_now: 'Retry now',
		},
		de: {
			booting: 'Lädt…',
			server_starting: 'Server wird gestartet, bitte warten…',
			attempt: 'Versuch {n}',
			retry_now: 'Jetzt erneut versuchen',
		},
	};

	const lang = computed(() => {
		if (typeof navigator === 'undefined') return 'en';
		return navigator.language.slice(0, 2) === 'de' ? 'de' : 'en';
	});

	const t = computed(() => STRINGS[lang.value] ?? STRINGS['en']!);

	const statusText = computed(() => {
		if (store.bootState === 'server-starting') return t.value.server_starting;
		return t.value.booting;
	});

	const attemptText = computed(() => (t.value.attempt ?? '').replace('{n}', String(store.retryCount)));

	watch(
		() => [store.bootState, store.retryCount] as const,
		([state]) => {
			if (state === 'server-starting') {
				announce(`${statusText.value} ${attemptText.value}`, 'polite');
			}
		}
	);

	return (
		<View
			style={{height: screenHeight()}}
			class={cx('shrink min-w-auto flex h-screen flex-col items-center justify-center gap-4')}
			role='status'
			accessibilityLiveRegion='polite'
		>
			<Svg
				class='animate-spin text-primary'
				accessibilityElementsHidden
				markup={`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"></path></svg>`}
			/>
			<Text class='shrink text-sm text-muted-foreground' web={{element: 'p'}}>
				{statusText.value}
			</Text>
			<If when={store.bootState === 'server-starting'}>
				<Text class='shrink text-xs text-muted-foreground' web={{element: 'p'}}>
					{attemptText.value}
				</Text>
				<HtmlButton
					class='shrink mt-1 rounded-md border border-border px-3 py-1.5 text-xs text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
					testID='boot-retry'
					type='button'
					onClick={() => {
						store.retryBoot();
					}}
				>
					<Text>{t.value.retry_now}</Text>
				</HtmlButton>
			</If>
			<If when={native}>
				<HtmlButton
					class='shrink rounded-md px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
					type='button'
					testID='change-server'
					onClick={changeServer}
				>
					<Text>{appText('change')}</Text>
				</HtmlButton>
			</If>
		</View>
	);
}
