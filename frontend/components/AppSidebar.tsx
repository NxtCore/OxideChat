import {View, Text} from 'nsh';
import {useEmit, unref, each, css} from '../lib/vue';
import {cx} from '../lib/utils';
import {HtmlImg, HtmlA} from '../ui/html';
import ChatList from './chat/ChatList';
import SidebarBudgetMeter from './SidebarBudgetMeter';
import WorkspaceManagerDialog from './workspace/WorkspaceManagerDialog';
import {
	ShadSidebar,
	ShadButton,
	ShadSidebarHeader,
	ShadSidebarTrigger,
	ShadSidebarContent,
	ShadSidebarFooter,
	ShadDropdownMenu,
	ShadDropdownMenuTrigger,
	ShadSidebarMenuButton,
	ShadAvatar,
	ShadAvatarFallback,
	ShadDropdownMenuContent,
	ShadDropdownMenuLabel,
	ShadDropdownMenuSeparator,
	ShadDropdownMenuSub,
	ShadDropdownMenuSubTrigger,
	ShadDropdownMenuSubContent,
	ShadDropdownMenuItem,
	iconic,
} from '../ui';
import {Archive, BookOpen, ChevronUp, Code2, LogOut, RefreshCw, Server, Settings, Settings2, Layers, Upload} from '../lib/icons';
import ArchivedChatsDialog from './chat/ArchivedChatsDialog';
import ImportChatsDialog from './chat/ImportChatsDialog';
import {docsUrl} from '../../legacy/utils/links';
import {useMainStore} from '../stores';
import {useWorkspaceStore} from '../stores/workspaceStore';
import {useChatStore} from '../stores/chatStore';
import {useBudgetStore} from '../stores/budgetStore';
import {useSidebar} from '../ui';
import {useRouter, useRoute} from '../lib/nuxt';
import {ref, computed, onMounted, watch} from '../lib/vue';
import type {ComponentProps} from '../lib/vue';
import {native} from '../lib/browser';
import {changeServer} from '../lib/change-server';
import {appText} from '../lib/app-text';
import {office} from '../lib/office';

export default function AppSidebar(props: ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();
	const {isMobile, open, setOpenMobile} = useSidebar();
	const chatStore = useChatStore();
	const workspaceStore = useWorkspaceStore();
	const budgetStore = useBudgetStore();
	const router = useRouter();
	const route = useRoute();

	watch(() => route.path, () => setOpenMobile(false));

	const showWorkspaceManager = ref(false);
	const showArchivedChats = ref(false);
	const showImportChats = ref(false);

	const userInitials = computed(() => {
		const username = store.auth.user?.username || 'U';
		return username.slice(0, 2).toUpperCase();
	});

	function openFromChat(path: string) {
		store.settingsReturnPath = route.path.startsWith('/chats/') ? route.fullPath : '/';
		router.push(path);
	}

	async function handleLogout() {
		if (await store.logout()) await router.push('/auth/login');
	}

	onMounted(() => {
		if (store.auth.isAuthenticated) {
			budgetStore.ensureMyBudget().catch(() => {});
		}
	});

	return (
		<>
			<ShadSidebar class='border-r border-sidebar-border bg-sidebar/50' collapsible='icon'>
				<ShadSidebarHeader class={iconic('border-b border-sidebar-border px-4 py-3.5 group-data-[collapsible=icon]:px-2')}>
					<View class='flex items-center gap-3'>
						<HtmlImg class={iconic('size-6 shrink-0 object-contain group-data-[collapsible=icon]:hidden')} src={store.appIcon} alt='' testID='app-icon' />
						<Text
							class={iconic('flex-1 truncate font-semibold text-foreground group-data-[collapsible=icon]:hidden')}
							testID='app-name'
							role='header'
							accessibilityLevel={2}
						>
							{store.appName}
						</Text>
						<If when={unref(isMobile)}>
							<ShadButton
								variant='ghost'
								size='icon'
								testID='chat-list-refresh'
								accessibilityLabel={store.getTranslation('common.refresh')}
								disabled={chatStore.chatsLoading || chatStore.chatsLoadingMore}
								onClick={() => chatStore.refreshChats()}
							>
								<RefreshCw class={cx('size-4', chatStore.chatsRefreshing && 'animate-spin')} />
							</ShadButton>
						</If>
						<If when={!unref(isMobile)}>
							<ShadSidebarTrigger
								class='mx-auto text-muted-foreground'
								testID='sidebar-toggle'
								accessibilityLabel={store.getTranslation('chat.shortcuts.toggle_sidebar')}
								accessibilityHint={store.getTranslation('chat.shortcuts.toggle_sidebar')}
								accessibilityState={{expanded: open()}}
							/>
						</If>
					</View>
				</ShadSidebarHeader>
				<ShadSidebarContent class='p-2'>
					<ChatList
						onOpenSearch={() => {
							emit('open-search');
						}}
					/>
				</ShadSidebarContent>
				<ShadSidebarFooter class={iconic('border-t border-sidebar-border p-4 group-data-[collapsible=icon]:px-2')}>
					<If when={budgetStore.pinned && budgetStore.myStatus?.budgets.length}>
						<SidebarBudgetMeter class={iconic('px-2 pb-1 group-data-[collapsible=icon]:hidden')} testID='pinned-budget' />
					</If>
					<ShadDropdownMenu>
						<ShadDropdownMenuTrigger asChild>
							<ShadSidebarMenuButton
								class='w-full justify-start text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'
								size='lg'
								testID='user-menu-trigger'
							>
								<ShadAvatar class='h-8 w-8'>
									<ShadAvatarFallback class='bg-primary text-primary-foreground'>
										<Text>{userInitials.value}</Text>
									</ShadAvatarFallback>
								</ShadAvatar>
								<View class={iconic('shrink min-w-auto flex flex-col items-start group-data-[collapsible=icon]:hidden')}>
									<Text class='shrink font-medium'>{store.auth.user?.username || store.getTranslation('common.user')}</Text>
									<Text class='shrink text-xs text-sidebar-foreground'>{store.auth.user?.email}</Text>
								</View>
								<ChevronUp class={iconic('ml-auto h-4 w-4 group-data-[collapsible=icon]:hidden')} />
							</ShadSidebarMenuButton>
						</ShadDropdownMenuTrigger>
						<ShadDropdownMenuContent class='w-56 border-border bg-popover' side='top' sideOffset={4}>
							<ShadDropdownMenuLabel class='text-popover-foreground'>
								<Text>{store.auth.user?.email}</Text>
							</ShadDropdownMenuLabel>
							<ShadDropdownMenuSeparator class='bg-border' />
							<ShadDropdownMenuSub>
								<ShadDropdownMenuSubTrigger class='text-popover-foreground'>
									<Layers class='mr-2 h-4 w-4' />
									<Text class='shrink min-w-auto'>{store.getTranslation('sidebar.workspace')}</Text>
									<Text class='shrink min-w-auto ml-auto text-xs text-muted-foreground'>
										{workspaceStore.activeWorkspace?.name || store.getTranslation('sidebar.all')}
									</Text>
								</ShadDropdownMenuSubTrigger>
								<ShadDropdownMenuSubContent class='border-border bg-popover'>
									<ShadDropdownMenuItem
										class='text-popover-foreground focus:bg-accent'
										onClick={() => {
											workspaceStore.setActiveWorkspace(null);
										}}
									>
										<Text class={cx('shrink min-w-auto', !workspaceStore.activeWorkspaceId ? 'font-medium' : '')}>
											{store.getTranslation('sidebar.all_chats')}
										</Text>
									</ShadDropdownMenuItem>
									<ShadDropdownMenuSeparator class='bg-border' />
									<Each of={each(workspaceStore.workspaces)} key={workspace => workspace.id}>
										{workspace => (
											<ShadDropdownMenuItem
												class='text-popover-foreground focus:bg-accent'
												onClick={() => {
													workspaceStore.setActiveWorkspace(workspace().id);
												}}
											>
												<View
													class='block mr-2 h-2.5 w-2.5 shrink-0 rounded-full border border-border'
													style={css({backgroundColor: workspace().color || 'var(--muted)'})}
												/>
												<Text class={cx('shrink min-w-auto', workspace().id === workspaceStore.activeWorkspaceId ? 'font-medium' : '')}>
													{workspace().name}
												</Text>
												<Text class='shrink min-w-auto ml-auto text-xs text-muted-foreground'>{workspace().chat_count}</Text>
											</ShadDropdownMenuItem>
										)}
									</Each>
									<If when={!office()}>
										<ShadDropdownMenuSeparator class='bg-border' />
										<ShadDropdownMenuItem
											class='text-popover-foreground focus:bg-accent'
											onClick={() => {
												showWorkspaceManager.value = true;
											}}
										>
											<Settings2 class='mr-2 h-4 w-4' />
											<Text class='shrink min-w-auto'>{store.getTranslation('sidebar.manage_workspaces')}</Text>
										</ShadDropdownMenuItem>
									</If>
								</ShadDropdownMenuSubContent>
							</ShadDropdownMenuSub>
							<If when={budgetStore.myStatus?.budgets.length && !budgetStore.pinned}>
								<ShadDropdownMenuSeparator class='bg-border' />
								<SidebarBudgetMeter class='px-2 py-2' />
							</If>
							<ShadDropdownMenuSeparator class='bg-border' />
							<ShadDropdownMenuItem
								class='text-popover-foreground focus:bg-accent focus:text-accent-foreground'
								testID='sidebar-archived-chats'
								onClick={() => {
									showArchivedChats.value = true;
								}}
							>
								<Archive class='mr-2 h-4 w-4' />
								<Text class='shrink min-w-auto'>{store.getTranslation('sidebar.archived_chats')}</Text>
							</ShadDropdownMenuItem>
							<If when={!office()}>
								<ShadDropdownMenuItem
									class='text-popover-foreground focus:bg-accent focus:text-accent-foreground'
									testID='sidebar-import-chats'
									onClick={() => {
										showImportChats.value = true;
									}}
								>
									<Upload class='mr-2 h-4 w-4' />
									<Text class='shrink min-w-auto'>{store.getTranslation('sidebar.import_chats')}</Text>
								</ShadDropdownMenuItem>
							</If>
							<ShadDropdownMenuSeparator class='bg-border' />
							<ShadDropdownMenuItem
								class='text-popover-foreground focus:bg-accent focus:text-accent-foreground'
								onClick={() => {
									openFromChat('/settings');
								}}
							>
								<Settings class='mr-2 h-4 w-4' />
								<Text class='shrink min-w-auto'>{store.getTranslation('settings.title')}</Text>
							</ShadDropdownMenuItem>
							<ShadDropdownMenuItem
								class='text-popover-foreground focus:bg-accent focus:text-accent-foreground'
								onClick={() => {
									openFromChat('/developer');
								}}
							>
								<Code2 class='mr-2 h-4 w-4' />
								<Text class='shrink min-w-auto'>{store.getTranslation('developer.title')}</Text>
							</ShadDropdownMenuItem>
							<ShadDropdownMenuItem class='text-popover-foreground focus:bg-accent focus:text-accent-foreground' asChild>
								<HtmlA
									class='shrink min-w-auto flex items-center gap-2'
									href={docsUrl(store.base?.language)}
									target='_blank'
									rel='noopener noreferrer'
									testID='sidebar-docs-link'
								>
									<BookOpen class='mr-2 h-4 w-4' />
									<Text class='shrink min-w-auto'>{store.getTranslation('sidebar.documentation')}</Text>
								</HtmlA>
							</ShadDropdownMenuItem>
							<If when={native}>
								<ShadDropdownMenuItem
									class='text-popover-foreground focus:bg-accent focus:text-accent-foreground'
									testID='sidebar-change-server'
									onClick={changeServer}
								>
									<Server class='mr-2 h-4 w-4' />
									<Text class='shrink min-w-auto'>{appText('change')}</Text>
								</ShadDropdownMenuItem>
							</If>
							<ShadDropdownMenuItem class='text-popover-foreground focus:bg-accent focus:text-accent-foreground' onClick={handleLogout}>
								<LogOut class='mr-2 h-4 w-4' />
								<Text class='shrink min-w-auto'>{store.getTranslation('sidebar.logout')}</Text>
							</ShadDropdownMenuItem>
						</ShadDropdownMenuContent>
					</ShadDropdownMenu>
				</ShadSidebarFooter>
			</ShadSidebar>
			<WorkspaceManagerDialog
				open={showWorkspaceManager.value}
				onUpdateOpen={($value: any) => {
					showWorkspaceManager.value = $value;
				}}
			/>
			<ArchivedChatsDialog
				open={showArchivedChats.value}
				onUpdateOpen={($value: any) => {
					showArchivedChats.value = $value;
				}}
			/>
			<ImportChatsDialog
				open={showImportChats.value}
				onUpdateOpen={($value: any) => {
					showImportChats.value = $value;
				}}
			/>
		</>
	);
}
