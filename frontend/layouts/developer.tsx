import {cx} from '../lib/utils';
import {View} from 'nsh';
import {renderSlot} from '../lib/vue';
import SkipLink from '../components/SkipLink';
import BootScreen from '../components/BootScreen';
import {ShadToaster} from '../ui';
import {useHead} from '../lib/nuxt';
import {useMainStore} from '../stores';
import {useRoute} from '../lib/nuxt';
import {useBootAuth} from '../composables/useBootAuth';
import {watch, onMounted} from '../lib/vue';
import type {ComponentProps} from '../lib/vue';

export default function LayoutsDeveloper(props: ComponentProps) {
	const store = useMainStore();

	useHead({
		bodyAttrs: {
			class: 'dark',
		},
	});

	const route = useRoute();
	const {checkAuth} = useBootAuth();

	watch(
		() => route.path,
		async () => {
			await checkAuth();
		}
	);

	onMounted(async () => {
		await checkAuth();
	});

	return (
		<>
			<SkipLink />
			<If
				when={store.bootState !== 'online' || store.auth.loading || !store.i18nReady}
				else={
					<View class={cx('container mx-auto flex max-w-12xl flex-1 flex-col p-3 pb-6 lg:max-h-dvh lg:overflow-y-hidden lg:p-6')}>
						{renderSlot(props.children)}
					</View>
				}
			>
				<View class='block' web={{element: 'main'}}>
					<BootScreen />
				</View>
			</If>
			<ShadToaster
				position='top-center'
				visibleToasts={5}
				toastOptions={{descriptionClass: '!text-foreground/80', class: 'bg-background border-border text-foreground'}}
			/>
		</>
	);
}
