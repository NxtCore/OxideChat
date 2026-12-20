<template>
	<SettingsPage :title="setup.existing?.name ?? t('title')" :description="setup.existing ? providerHost(setup.existing.base_url) : ''" :form="settingsForm">
		<template #leading>
			<ShadButton variant="ghost" size="icon" class="shrink-0" :aria-label="t('setup.back')" data-testid="provider-editor-back" @click="router.push('/settings/providers')">
				<ArrowLeft class="h-4 w-4" />
			</ShadButton>
			<div v-if="setup.existing" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted">
				<ModelIcon :provider="setup.hosted?.icon ?? setup.existing.vendor ?? setup.existing.name" />
			</div>
		</template>
		<template v-if="setup.existing" #actions>
			<div class="flex items-center gap-2 pr-1">
				<ShadLabel for="provider-enabled" class="text-sm font-normal">{{ t('list.enabled') }}</ShadLabel>
				<ShadSwitch id="provider-enabled" v-model="setup.form.isEnabled" data-testid="provider-enabled" />
			</div>
			<ShadButton variant="outline" :disabled="!setup.canTest || setup.testing" data-testid="provider-test" @click="setup.test()">
				<Loader2 v-if="setup.testing" class="h-4 w-4 animate-spin" />
				<PlugZap v-else class="h-4 w-4" />
				{{ t('test') }}
			</ShadButton>
			<ShadButton variant="outline" :disabled="syncing" data-testid="provider-sync" @click="sync">
				<Loader2 v-if="syncing" class="h-4 w-4 animate-spin" />
				<RotateCw v-else class="h-4 w-4" />
				{{ t('setup.sync') }}
			</ShadButton>
			<ShadButton variant="outline" class="text-destructive" data-testid="provider-delete" @click="deleteOpen = true">
				<Trash2 class="h-4 w-4" />
				{{ store.getTranslation('common.delete') }}
			</ShadButton>
		</template>

		<SettingsDetailSkeleton v-if="loading" tabs />
		<div v-else-if="loadFailed" class="flex flex-col items-center gap-3 py-12 text-muted-foreground" data-testid="provider-load-error">
			<p>{{ t('setup.load_error') }}</p>
			<ShadButton variant="outline" size="sm" @click="loadProvider">{{ store.getTranslation('assignments.retry') }}</ShadButton>
		</div>
		<p v-else-if="!setup.existing" class="py-12 text-center text-muted-foreground">{{ t('setup.not_found') }}</p>
		<template v-else>
			<ShadTabs v-model="tab" class="mb-5 w-full">
				<ShadTabsList>
					<ShadTabsTrigger v-for="name in tabs" :key="name" :value="name" :data-testid="`provider-tab-${name}`">{{ t(`setup.tab_${name}`) }}</ShadTabsTrigger>
				</ShadTabsList>
			</ShadTabs>
			<SettingsProvidersConnection v-show="tab === 'connection'" :setup="setup" />
			<SettingsProvidersEndpoints v-show="tab === 'endpoints'" :setup="setup" />
			<SettingsProvidersModels v-show="tab === 'models'" :setup="setup" />
			<SettingsProvidersCosts v-show="tab === 'costs'" :setup="setup" />
			<SettingsProvidersBilling v-show="tab === 'billing'" :provider-id="setup.existing.id" :kind="setup.existing.kind" />
			<SettingsProvidersCatalog v-if="tab === 'catalog'" :provider-id="setup.existing.id" />
		</template>

		<ShadDialog v-model:open="deleteOpen">
			<ShadDialogContent class="sm:max-w-md">
				<ShadDialogHeader>
					<ShadDialogTitle>{{ t('setup.delete_title') }}</ShadDialogTitle>
					<ShadDialogDescription>{{ t('setup.delete_description') }}</ShadDialogDescription>
				</ShadDialogHeader>
				<ShadDialogFooter>
					<ShadButton variant="outline" @click="deleteOpen = false">{{ store.getTranslation('common.cancel') }}</ShadButton>
					<ShadButton variant="destructive" :disabled="deleting" data-testid="provider-delete-confirm" @click="remove">
						<Loader2 v-if="deleting" class="h-4 w-4 animate-spin" />
						{{ store.getTranslation('common.delete') }}
					</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	</SettingsPage>
</template>

<script setup lang="ts">
import {ArrowLeft, Loader2, PlugZap, RotateCw, Trash2} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {providerHost} from '~/utils/providerTemplates';

definePageMeta({
	titleKey: 'settings.tabs.providers',
	titleFallback: 'Provider',key: route => route.fullPath});

const store = useMainStore();
const route = useRoute();
const router = useRouter();
const t = (key: string, params?: Record<string, string | number>) => store.getTranslation(`settings.providers.${key}`, params);
const setup = useProviderSetup();

const loading = ref(true);
const loadFailed = ref(false);
const syncing = ref(false);
const deleteOpen = ref(false);
const deleting = ref(false);
const tab = ref('connection');
const tabs = computed(() => ['connection', 'endpoints', 'models', 'costs', 'billing', ...(setup.existing?.kind === 'OPENROUTER' ? ['catalog'] : [])]);

const settingsForm = useSettingsForm({
	value: () => setup.form,
	restore: saved => Object.assign(setup.form, saved),
	save: async () => {
		const saved = await setup.save();
		setup.load(saved);
	},
	validate: () => setup.problem(),
	savedKey: 'settings.providers.save_success',
	errorKey: 'settings.providers.save_error',
});

async function sync() {
	if (!setup.existing) return;
	syncing.value = true;
	try {
		const result = (await syncProvider(setup.existing.id)) as {success: boolean; message: string};
		if (!result.success) throw new Error(result.message);
		store.toast(t('syncing_provider_success'), {type: 'success'});
	} catch (e: any) {
		store.toast(t('syncing_provider_failed'), {type: 'error', description: e?.message});
	} finally {
		syncing.value = false;
	}
}

async function remove() {
	if (!setup.existing) return;
	deleting.value = true;
	try {
		await deleteProvider(setup.existing.id);
		settingsForm.reset();
		settingsForm.markSaved();
		store.toast(t('delete_success'), {type: 'success'});
		await router.push('/settings/providers');
	} catch (e: any) {
		store.toast(t('delete_error'), {type: 'error', description: e?.message});
	} finally {
		deleting.value = false;
	}
}

onMounted(async () => {
	setup.loadRates();
	await loadProvider();
});

async function loadProvider() {
	loading.value = true;
	loadFailed.value = false;
	try {
		setup.load(await adminProvider(String(route.params.id)));
		settingsForm.markSaved();
	} catch (e: any) {
		if (e?.status !== 404) {
			loadFailed.value = true;
			console.error('Failed to load provider:', e);
		}
	} finally {
		loading.value = false;
	}
}
</script>
