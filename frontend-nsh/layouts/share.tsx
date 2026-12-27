import {cx} from '../lib/utils';
import {View, Text} from 'nsh';
import {renderSlot} from '../lib/vue';
import {HtmlImg} from '../ui/html';
import SkipLink from '../components/SkipLink';
import BootScreen from '../components/BootScreen';
import {ShadButton, ShadToaster} from '../ui';
import {NuxtLink} from '../lib/nuxt';
import {useHead} from '../lib/nuxt';
import {useMainStore} from '../stores';
import {useRoute} from '../lib/nuxt';
import {useBootAuth} from '../composables/useBootAuth';
import {onMounted} from '../lib/vue';
import {withRedirect} from '../../frontend/utils/redirect';
import type {ComponentProps} from '../lib/vue';
import {screenHeight} from '../lib/screen';

export default function LayoutsShare(props: ComponentProps) {
	const store = useMainStore();
	const route = useRoute();
	const {checkAuth} = useBootAuth();

	useHead({
		bodyAttrs: {
			class: 'dark',
		},
	});

	onMounted(async () => {
		await checkAuth();
	});

	return (
		<>
			<SkipLink />
			<If
				when={store.bootState !== 'online' || store.auth.loading || !store.i18nReady}
				else={
					<View style={{minHeight: screenHeight()}} class={cx('flex min-h-screen flex-col bg-background text-foreground')}>
						<View class='shrink block sticky top-0 z-20 border-b border-border bg-background/95 backdrop-blur' web={{element: 'header'}}>
							<View class='mx-auto flex h-14 max-w-4xl items-center justify-between gap-4 px-4'>
								<View class='shrink flex min-w-0 items-center gap-2.5'>
									<HtmlImg class='h-7 w-7 shrink-0 object-contain' src={store.appIcon} alt='' />
									<Text class='shrink truncate text-sm font-semibold text-foreground'>{store.appName}</Text>
									<View class='shrink min-w-auto hidden rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs text-muted-foreground sm:inline-flex'>
										<Text class='shrink min-w-auto'>{store.getTranslation('chat.share.viewer_readonly')}</Text>
									</View>
								</View>
								<ShadButton asChild size='sm' variant='outline'>
									<NuxtLink to={store.auth.isAuthenticated ? '/' : withRedirect('/auth/login', route.path)} testID='share-header-link'>
										<Text>
											{store.auth.isAuthenticated
												? store.getTranslation('chat.share.viewer_open_app', {app: store.appName})
												: store.getTranslation('chat.share.viewer_sign_in')}
										</Text>
									</NuxtLink>
								</ShadButton>
							</View>
						</View>
						<View class='block flex-1' web={{element: 'main'}}>
							{renderSlot(props.children)}
						</View>
					</View>
				}
			>
				<View class='block' web={{element: 'main'}}>
					<BootScreen />
				</View>
			</If>
			<ShadToaster position='top-center' visibleToasts={5} toastOptions={{descriptionClass: '!text-white'}} />
		</>
	);
}
