<template>
	<SettingsPage :title="overview?.profile.username ?? t(loading ? 'loading' : 'not_found_title')" :description="overview?.profile.email" :form="settingsForm">
		<template #leading>
			<ShadButton variant="ghost" size="icon" class="shrink-0" :aria-label="t('back')" data-testid="user-back" @click="router.push('/settings/users')">
				<ArrowLeft class="h-4 w-4" />
			</ShadButton>
			<div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground" aria-hidden="true">
				<template v-if="overview">{{ overview.profile.username.slice(0, 2).toUpperCase() }}</template>
				<User v-else class="h-5 w-5" />
			</div>
		</template>
		<template v-if="overview" #actions>
			<ShadButton v-if="store.hasPermission(ADMIN_ANALYTICS_VIEW)" as-child variant="outline">
				<NuxtLink :to="`/settings/analytics?user_id=${userId}`" data-testid="user-analytics">
					<BarChart2 class="h-4 w-4" />
					{{ store.getTranslation('settings.admin_users.view_analytics') }}
				</NuxtLink>
			</ShadButton>
			<template v-if="overview.can_edit && !isSelf">
				<ShadButton v-if="overview.profile.disabled_at" variant="outline" :disabled="togglingEnabled" data-testid="user-enable" @click="setEnabled(true)">
					<UserCheck class="h-4 w-4" />
					{{ t('enable') }}
				</ShadButton>
				<ShadButton v-else variant="outline" data-testid="user-disable" @click="disableOpen = true">
					<UserX class="h-4 w-4" />
					{{ t('disable') }}
				</ShadButton>
			</template>
			<ShadButton v-if="overview.can_edit && !isSelf" variant="outline" data-testid="user-delete" @click="deleteOpen = true">
				<Trash2 class="h-4 w-4" />
				{{ store.getTranslation('settings.admin_users.delete_user') }}
			</ShadButton>
		</template>

		<SettingsDetailSkeleton v-if="loading" tabs />

		<div v-else-if="!overview" class="flex items-center justify-center py-12 text-muted-foreground">
			<p data-testid="user-not-found">{{ t('not_found') }}</p>
		</div>

		<template v-else>
			<ShadTabs v-model="currentTab" class="mb-5 w-full">
				<div class="overflow-x-auto">
					<ShadTabsList>
						<ShadTabsTrigger v-for="tab in tabs" :key="tab" :value="tab" :data-testid="`user-tab-${tab}`">{{ t(`tabs.${tab}`) }}</ShadTabsTrigger>
					</ShadTabsList>
				</div>
			</ShadTabs>

			<SettingsUsersProfileTab v-show="currentTab === 'profile'" :overview="overview" :form="form" @changed="load" />
			<SettingsUsersRolesTab v-show="currentTab === 'roles'" :overview="overview" :targets="targetsOf('role')" :editable="canAssign('role')" @replace="targets => replaceKind('role', targets)" />
			<SettingsUsersTeamsTab
				v-show="currentTab === 'teams'"
				:overview="overview"
				:targets="targetsOf('team')"
				:editable="canAssign('team')"
				:active="currentTab === 'teams'"
				@replace="targets => replaceKind('team', targets)"
			/>
			<SettingsUsersModelsTab v-if="overview.model_access" v-show="currentTab === 'models'" :access="overview.model_access" />
			<SettingsUsersPresetsTab v-if="overview.presets" v-show="currentTab === 'presets'" :presets="overview.presets" :user-id="userId" :teams="overview.teams" />
			<SettingsUsersBudgetsTab v-if="overview.budgets" v-show="currentTab === 'budgets'" :budgets="overview.budgets" :teams="overview.teams" />
			<SettingsUsersKeysTab v-if="overview.keys" v-show="currentTab === 'keys'" :keys="overview.keys" />
		</template>

		<ShadDialog v-model:open="disableOpen">
			<ShadDialogContent class="sm:max-w-[420px]">
				<ShadDialogHeader>
					<ShadDialogTitle>{{ t('disable') }}</ShadDialogTitle>
					<ShadDialogDescription>{{ store.getTranslation('settings.user_detail.disable_confirm', {username: overview?.profile.username ?? ''}) }}</ShadDialogDescription>
				</ShadDialogHeader>
				<ShadDialogFooter>
					<ShadButton variant="outline" @click="disableOpen = false">{{ store.getTranslation('common.cancel') }}</ShadButton>
					<ShadButton variant="destructive" :disabled="togglingEnabled" data-testid="user-disable-confirm" @click="setEnabled(false)">
						<Loader2 v-if="togglingEnabled" class="h-4 w-4 animate-spin" />
						{{ t('disable') }}
					</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>

		<ShadDialog v-model:open="deleteOpen">
			<ShadDialogContent class="sm:max-w-[420px]">
				<ShadDialogHeader>
					<ShadDialogTitle>{{ store.getTranslation('settings.admin_users.delete_user') }}</ShadDialogTitle>
					<ShadDialogDescription>{{ store.getTranslation('settings.admin_users.delete_confirm', {username: overview?.profile.username ?? ''}) }}</ShadDialogDescription>
				</ShadDialogHeader>
				<ShadDialogFooter>
					<ShadButton variant="outline" @click="deleteOpen = false">{{ store.getTranslation('common.cancel') }}</ShadButton>
					<ShadButton variant="destructive" :disabled="deleting" data-testid="user-delete-confirm" @click="remove">
						<Loader2 v-if="deleting" class="h-4 w-4 animate-spin" />
						{{ store.getTranslation('common.delete') }}
					</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	</SettingsPage>
</template>

<script setup lang="ts">
definePageMeta({titleKey: 'settings.tabs.admin_users', titleFallback: 'User Details'});

import {ArrowLeft, BarChart2, Loader2, Trash2, User, UserCheck, UserX} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import type {AssignmentKind, AssignmentTarget} from '~/types/assignments';
import {ADMIN_ANALYTICS_VIEW} from '~/types/generated/permissions';
import type {UserOverviewResponse} from '~/types/users';

const TABS = ['profile', 'roles', 'teams', 'models', 'presets', 'budgets', 'keys'] as const;
type UserTab = (typeof TABS)[number];

const store = useMainStore();
const route = useRoute();
const router = useRouter();

const t = (key: string) => store.getTranslation(`settings.user_detail.${key}`);

const userId = route.params.id as string;
const assignmentsPath = `/api/v1/admin/users/${userId}/assignments`;

const overview = ref<UserOverviewResponse | null>(null);
const loading = ref(true);
const deleteOpen = ref(false);
const deleting = ref(false);
const disableOpen = ref(false);
const togglingEnabled = ref(false);
const form = reactive({email: '', username: ''});
const {data: assignments, targets: assignmentTargets, stage, part: assignmentsPart} = useAssignments({path: assignmentsPath, saved: load});

const queryTab = route.query.tab as UserTab | undefined;
const currentTab = ref<UserTab>(queryTab && TABS.includes(queryTab) ? queryTab : 'profile');

const isSelf = computed(() => userId === store.auth.user?.id);
const tabs = computed(() => {
	const sections: Partial<Record<UserTab, unknown>> = {
		models: overview.value?.model_access,
		presets: overview.value?.presets,
		budgets: overview.value?.budgets,
		keys: overview.value?.keys,
	};
	return TABS.filter(tab => !(tab in sections) || sections[tab]);
});

const settingsForm = useSettingsForm({
	value: () => form,
	restore: saved => Object.assign(form, saved),
	savedKey: 'settings.admin_users.edit_success',
	errorKey: 'settings.admin_users.edit_error',
	canEdit: () => overview.value?.can_edit ?? false,
	save: async () => {
		await updateAdminUser(userId, {email: form.email, username: form.username});
		await load();
	},
});

settingsForm.register(assignmentsPart);

const targetsOf = (kind: AssignmentKind) => assignmentTargets.value.filter(target => target.kind === kind);
const canAssign = (kind: AssignmentKind) => assignments.value?.kinds.includes(kind) ?? false;

async function load() {
	try {
		const loaded = await adminUserOverview(userId);
		const keepEdits = settingsForm.isDirty && !settingsForm.saving;
		overview.value = loaded;
		assignments.value = loaded.assignments;
		if (!tabs.value.includes(currentTab.value)) currentTab.value = 'profile';
		if (!keepEdits) {
			Object.assign(form, {email: loaded.profile.email, username: loaded.profile.username});
			settingsForm.markSaved();
		}
	} catch (e: any) {
		if (e?.status !== 404) store.toast(t('load_error'), {type: 'error', description: errorMessage(e, '')});
	} finally {
		loading.value = false;
	}
}

function replaceKind(kind: AssignmentKind, targets: AssignmentTarget[]) {
	stage([...assignmentTargets.value.filter(target => target.kind !== kind), ...targets]);
}

async function setEnabled(enabled: boolean) {
	togglingEnabled.value = true;
	try {
		await updateAdminUser(userId, {enabled}, '/enabled');
		if (overview.value) overview.value.profile.disabled_at = enabled ? null : new Date().toISOString();
		store.toast(t(enabled ? 'enable_success' : 'disable_success'), {type: 'success'});
		disableOpen.value = false;
		await load();
	} catch (e: any) {
		store.toast(t(enabled ? 'enable_error' : 'disable_error'), {type: 'error', description: errorMessage(e, '')});
	} finally {
		togglingEnabled.value = false;
	}
}

async function remove() {
	deleting.value = true;
	try {
		await deleteAdminUser(userId);
		store.toast(store.getTranslation('settings.admin_users.delete_success'), {type: 'success'});
		deleteOpen.value = false;
		await router.push('/settings/users');
	} catch (e: any) {
		store.toast(store.getTranslation('settings.admin_users.delete_error'), {type: 'error', description: errorMessage(e, '')});
	} finally {
		deleting.value = false;
	}
}

watch(currentTab, tab => router.replace({query: tab === 'profile' ? {} : {tab}}));

onMounted(load);
</script>
