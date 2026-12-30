<template>
	<ShadSidebar collapsible="icon" class="border-r border-sidebar-border bg-sidebar/50">
		<ShadSidebarHeader class="border-b border-sidebar-border px-4 py-3.5 group-data-[collapsible=icon]:px-2">
			<div class="flex items-center gap-3">
				<img :src="store.appIcon" alt="" class="size-6 shrink-0 object-contain group-data-[collapsible=icon]:hidden" data-testid="app-icon" />
				<h2 class="flex-1 truncate font-semibold text-foreground group-data-[collapsible=icon]:hidden" data-testid="app-name">{{ store.appName }}</h2>
				<ShadSidebarTrigger
					v-if="!isMobile"
					class="mx-auto text-muted-foreground"
					data-testid="sidebar-toggle"
					:aria-expanded="open"
					:aria-label="store.getTranslation('chat.shortcuts.toggle_sidebar')"
					:title="store.getTranslation('chat.shortcuts.toggle_sidebar')"
				/>
			</div>
		</ShadSidebarHeader>

		<ShadSidebarContent class="p-2">
			<ChatList @open-search="emit('open-search')" />
		</ShadSidebarContent>

		<ShadSidebarFooter class="border-t border-sidebar-border p-4 group-data-[collapsible=icon]:px-2">
			<SidebarBudgetMeter
				v-if="budgetStore.pinned && budgetStore.myStatus?.budgets.length"
				class="px-2 pb-1 group-data-[collapsible=icon]:hidden"
				data-testid="pinned-budget"
			/>
			<ShadDropdownMenu>
				<ShadDropdownMenuTrigger as-child>
					<ShadSidebarMenuButton size="lg" data-testid="user-menu-trigger" class="w-full justify-start text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground">
						<ShadAvatar class="h-8 w-8">
							<ShadAvatarFallback class="bg-primary text-primary-foreground">
								{{ userInitials }}
							</ShadAvatarFallback>
						</ShadAvatar>
						<div class="flex flex-col items-start group-data-[collapsible=icon]:hidden">
							<span class="font-medium">{{ store.auth.user?.username || store.getTranslation('common.user') }}</span>
							<span class="text-xs text-sidebar-foreground">{{ store.auth.user?.email }}</span>
						</div>
						<ChevronUp class="ml-auto h-4 w-4 group-data-[collapsible=icon]:hidden" />
					</ShadSidebarMenuButton>
				</ShadDropdownMenuTrigger>
				<ShadDropdownMenuContent side="top" class="w-56 border-border bg-popover" :side-offset="4">
					<ShadDropdownMenuLabel class="text-popover-foreground">
						{{ store.auth.user?.email }}
					</ShadDropdownMenuLabel>
					<ShadDropdownMenuSeparator class="bg-border" />
					<ShadDropdownMenuSub>
						<ShadDropdownMenuSubTrigger class="text-popover-foreground">
							<Layers class="mr-2 h-4 w-4" />
							<span>{{ store.getTranslation('sidebar.workspace') }}</span>
							<span class="ml-auto text-xs text-muted-foreground">
								{{ workspaceStore.activeWorkspace?.name || store.getTranslation('sidebar.all') }}
							</span>
						</ShadDropdownMenuSubTrigger>
						<ShadDropdownMenuSubContent class="border-border bg-popover">
							<ShadDropdownMenuItem class="text-popover-foreground focus:bg-accent" @click="workspaceStore.setActiveWorkspace(null)">
								<span :class="!workspaceStore.activeWorkspaceId ? 'font-medium' : ''">{{ store.getTranslation('sidebar.all_chats') }}</span>
							</ShadDropdownMenuItem>
							<ShadDropdownMenuSeparator class="bg-border" />
							<ShadDropdownMenuItem
								v-for="workspace in workspaceStore.workspaces"
								:key="workspace.id"
								class="text-popover-foreground focus:bg-accent"
								@click="workspaceStore.setActiveWorkspace(workspace.id)"
							>
								<span class="mr-2 h-2.5 w-2.5 shrink-0 rounded-full border border-border" :style="{backgroundColor: workspace.color || 'var(--muted)'}" />
								<span :class="workspace.id === workspaceStore.activeWorkspaceId ? 'font-medium' : ''">
									{{ workspace.name }}
								</span>
								<span class="ml-auto text-xs text-muted-foreground">{{ workspace.chat_count }}</span>
							</ShadDropdownMenuItem>
							<ShadDropdownMenuSeparator class="bg-border" />
							<ShadDropdownMenuItem class="text-popover-foreground focus:bg-accent" @click="showWorkspaceManager = true">
								<Settings2 class="mr-2 h-4 w-4" />
								<span>{{ store.getTranslation('sidebar.manage_workspaces') }}</span>
							</ShadDropdownMenuItem>
						</ShadDropdownMenuSubContent>
					</ShadDropdownMenuSub>

					<template v-if="budgetStore.myStatus?.budgets.length && !budgetStore.pinned">
						<ShadDropdownMenuSeparator class="bg-border" />
						<SidebarBudgetMeter class="px-2 py-2" />
					</template>

					<ShadDropdownMenuSeparator class="bg-border" />
					<ShadDropdownMenuItem data-testid="sidebar-archived-chats" class="text-popover-foreground focus:bg-accent focus:text-accent-foreground" @click="showArchivedChats = true">
						<Archive class="mr-2 h-4 w-4" />
						<span>{{ store.getTranslation('sidebar.archived_chats') }}</span>
					</ShadDropdownMenuItem>
					<ShadDropdownMenuItem data-testid="sidebar-import-chats" class="text-popover-foreground focus:bg-accent focus:text-accent-foreground" @click="showImportChats = true">
						<Upload class="mr-2 h-4 w-4" />
						<span>{{ store.getTranslation('sidebar.import_chats') }}</span>
					</ShadDropdownMenuItem>
					<ShadDropdownMenuSeparator class="bg-border" />
					<ShadDropdownMenuItem class="text-popover-foreground focus:bg-accent focus:text-accent-foreground" @click="openFromChat('/settings')">
						<Settings class="mr-2 h-4 w-4" />
						<span>{{ store.getTranslation('settings.title') }}</span>
					</ShadDropdownMenuItem>
					<ShadDropdownMenuItem class="text-popover-foreground focus:bg-accent focus:text-accent-foreground" @click="openFromChat('/developer')">
						<Code2 class="mr-2 h-4 w-4" />
						<span>{{ store.getTranslation('developer.title') }}</span>
					</ShadDropdownMenuItem>
					<ShadDropdownMenuItem as-child class="text-popover-foreground focus:bg-accent focus:text-accent-foreground">
						<a :href="docsUrl(store.base?.language)" target="_blank" rel="noopener noreferrer" data-testid="sidebar-docs-link">
							<BookOpen class="mr-2 h-4 w-4" />
							<span>{{ store.getTranslation('sidebar.documentation') }}</span>
						</a>
					</ShadDropdownMenuItem>
					<ShadDropdownMenuItem class="text-popover-foreground focus:bg-accent focus:text-accent-foreground" @click="handleLogout">
						<LogOut class="mr-2 h-4 w-4" />
						<span>{{ store.getTranslation('sidebar.logout') }}</span>
					</ShadDropdownMenuItem>
				</ShadDropdownMenuContent>
			</ShadDropdownMenu>
		</ShadSidebarFooter>
	</ShadSidebar>

	<WorkspaceManagerDialog v-model:open="showWorkspaceManager" />
	<ArchivedChatsDialog v-model:open="showArchivedChats" />
	<ImportChatsDialog v-model:open="showImportChats" />
</template>

<script setup lang="ts">
import {Archive, BookOpen, ChevronUp, Code2, LogOut, Settings, Settings2, Layers, Upload} from 'lucide-vue-next';
import ArchivedChatsDialog from './chat/ArchivedChatsDialog.vue';
import ImportChatsDialog from './chat/ImportChatsDialog.vue';
import {docsUrl} from '~/utils/links';
import {useMainStore} from '@/stores';
import {useWorkspaceStore} from '@/stores/workspaceStore';
import {useBudgetStore} from '@/stores/budgetStore';
import {useSidebar} from '@/components/ui/sidebar';

const emit = defineEmits<{'open-search': []}>();

const store = useMainStore();
const {isMobile, open} = useSidebar();
const workspaceStore = useWorkspaceStore();
const budgetStore = useBudgetStore();
const router = useRouter();
const route = useRoute();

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
</script>
