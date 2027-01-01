import {cx} from '../lib/utils';
import {View, Text} from 'nsh';
import {renderSlot, unref} from '../lib/vue';
import SkipLink from '../components/SkipLink';
import BootScreen from '../components/BootScreen';
import OfficeSignIn from '../components/OfficeSignIn';
import AppSidebar from '../components/AppSidebar';
import ChatShortcutsHelpDialog from '../components/chat/ShortcutsHelpDialog';
import ChatSearchModal from '../components/chat/ChatSearchModal';
import {ShadSidebarProvider, ShadSidebarInset, ShadSidebarTrigger, ShadToaster} from '../ui';
import {teleported} from '../lib/teleport';
import {useMainStore} from '../stores';
import {useChatStore} from '../stores/chatStore';
import {useRoute} from '../lib/nuxt';
import {useBootAuth} from '../composables/useBootAuth';
import {useChatShortcuts} from '../composables/useChatShortcuts';
import {watch, onMounted} from '../lib/vue';
import type {ComponentProps} from '../lib/vue';
import {screenHeight} from '../lib/screen';
import {office} from '../lib/office';

export default function LayoutsDefault(props: ComponentProps) {
	const store = useMainStore();

	const chatStore = useChatStore();
	const route = useRoute();
	const {checkAuth} = useBootAuth();
	const {helpOpen: shortcutsHelpOpen, searchOpen} = useChatShortcuts();

	watch(
		() => route.path,
		async () => {
			await checkAuth();
		}
	);

	onMounted(async () => {
		const authResult = await checkAuth();
		if (!authResult?.authenticated || (route.meta.layout && route.meta.layout !== 'default')) return;
		if (chatStore.initialized) {
			chatStore.refreshSharedData();
			return;
		}
		const routeChatId = typeof route.params.id === 'string' && route.path.startsWith('/chats/') ? route.params.id : null;
		await chatStore.init({initialChatId: routeChatId});
	});

	return (
		<>
			<SkipLink />
			<If
				when={store.bootState !== 'online' || !store.i18nReady || store.auth.loading || (store.auth.isAuthenticated ? !chatStore.initialized : !office() && !route.path.startsWith('/auth/'))}
				else={
					<If
						when={!store.auth.isAuthenticated}
						else={
							<ShadSidebarProvider style={{height: screenHeight()}} class={cx('flex h-screen overflow-hidden w-full')}>
								<AppSidebar
									onOpenSearch={() => {
										searchOpen.value = true;
									}}
								/>
								<ShadSidebarInset class='flex-1 flex flex-col min-w-0'>
									<View class='flex items-center gap-2 px-3 py-2 border-b border-border md:hidden shrink-0' web={{element: 'header'}}>
										<ShadSidebarTrigger class='h-8 w-8' />
										<Text class='shrink truncate text-sm font-semibold'>{store.appName}</Text>
										<View class='min-w-auto block ml-auto shrink-0'>{teleported('mobile-header-actions')?.()}</View>
									</View>
									<View class='block flex-1 min-h-0'>{renderSlot(props.children)}</View>
								</ShadSidebarInset>
								<ChatShortcutsHelpDialog
									open={unref(shortcutsHelpOpen)}
									onUpdateOpen={($value: any) => {
										shortcutsHelpOpen.value = $value;
									}}
								/>
								<ChatSearchModal
									open={unref(searchOpen)}
									onUpdateOpen={($value: any) => {
										searchOpen.value = $value;
									}}
								/>
							</ShadSidebarProvider>
						}
					>
						<View class='block' web={{element: 'main'}}>
							<If when={office()} else={renderSlot(props.children)}>
								<OfficeSignIn />
							</If>
						</View>
					</If>
				}
			>
				<View class='block' web={{element: 'main'}}>
					<BootScreen />
				</View>
			</If>
			<ShadToaster position='top-center' visibleToasts={5} toastOptions={{descriptionClass: 'text-popover-foreground'}} />
		</>
	);
}
