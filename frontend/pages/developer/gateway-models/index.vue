<template>
	<SettingsPage class="!p-0" :title="t('title')" :description="t('description')">
		<template v-if="canEdit" #actions>
			<ShadButton data-testid="gateway-model-create" @click="router.push('/developer/gateway-models/new')">
				<Plus class="h-4 w-4" />
				{{ t('create') }}
			</ShadButton>
		</template>

		<SettingsListSkeleton v-if="!gatewayModels.loaded" :rows="4" />

		<template v-else>
			<ShadTabs v-model="tab" class="mb-5 w-full">
				<ShadTabsList>
					<ShadTabsTrigger v-for="id in TABS" :key="id" :value="id" :data-testid="`gateway-models-tab-${id}`">{{ t(`tab_${id}`) }}</ShadTabsTrigger>
				</ShadTabsList>
			</ShadTabs>

			<template v-if="tab === 'aliases'">
				<SettingsListSkeleton v-if="!gatewayModels.aliasesLoaded" :rows="4" />
				<DeveloperGatewayAliasesTab
					v-else
					:models="gatewayModels.models"
					:model-aliases="gatewayModels.modelAliases"
					:can-edit="canEdit"
					@update="applyAliases"
				/>
			</template>

			<div
				v-else-if="gatewayModels.models.length === 0"
				class="flex flex-col items-center rounded-xl border border-dashed border-border px-6 py-12 text-center"
				data-testid="gateway-models-empty"
			>
				<Network class="mb-4 h-8 w-8 text-muted-foreground opacity-60" />
				<p class="font-medium text-foreground">{{ t('empty_title') }}</p>
				<p class="mt-1 max-w-md text-sm text-muted-foreground">{{ t('empty_description') }}</p>
				<ShadButton v-if="canEdit" class="mt-5" @click="router.push('/developer/gateway-models/new')">
					<Plus class="h-4 w-4" />
					{{ t('create') }}
				</ShadButton>
			</div>

			<div v-else class="space-y-2">
				<div
					v-for="model in gatewayModels.models"
					:key="model.id"
					data-testid="gateway-model-row"
					:data-name="model.name"
					class="flex items-center gap-4 rounded-lg border border-border bg-card px-4 py-3"
				>
					<div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/10">
						<Network class="h-5 w-5 text-primary" />
					</div>
					<NuxtLink :to="`/developer/gateway-models/${model.id}`" class="min-w-0 flex-1">
						<div class="flex flex-wrap items-center gap-1.5">
							<span class="font-mono text-sm font-medium text-foreground">{{ model.name }}</span>
							<span
								v-for="alias in model.aliases"
								:key="alias"
								class="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground"
								data-testid="gateway-model-alias"
								>{{ alias }}</span
							>
						</div>
						<p class="truncate text-sm text-muted-foreground" data-testid="gateway-model-summary">{{ summary(model) }}</p>
					</NuxtLink>
					<button
						type="button"
						class="hidden size-6 min-h-6 min-w-6 items-center justify-center rounded-md text-xs text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline-flex"
						:aria-label="t('copy_name')"
						:title="t('copy_name')"
						@click="store.copyToClipboard(model.name)"
					>
						<Copy class="h-3.5 w-3.5" aria-hidden="true" />
					</button>
					<ShadSwitch
						v-if="canEdit"
						data-testid="gateway-model-enabled"
						:model-value="model.enabled"
						:aria-label="t('enabled')"
						@update:model-value="value => setEnabled(model, Boolean(value))"
					/>
					<ShadDropdownMenu>
						<ShadDropdownMenuTrigger as-child>
							<ShadButton variant="ghost" size="icon" class="h-8 w-8" data-testid="gateway-model-menu" :aria-label="t('actions')">
								<MoreHorizontal class="h-4 w-4" />
							</ShadButton>
						</ShadDropdownMenuTrigger>
						<ShadDropdownMenuContent align="end" class="border-border bg-popover">
							<ShadDropdownMenuItem class="text-popover-foreground focus:bg-accent" @click="router.push(`/developer/gateway-models/${model.id}`)">
								<Pencil v-if="canEdit" class="mr-2 h-4 w-4" />
								<Eye v-else class="mr-2 h-4 w-4" />
								{{ t(canEdit ? 'edit' : 'view') }}
							</ShadDropdownMenuItem>
							<template v-if="canEdit">
								<ShadDropdownMenuItem data-testid="gateway-model-duplicate" class="text-popover-foreground focus:bg-accent" @click="duplicate(model)">
									<CopyPlus class="mr-2 h-4 w-4" />
									{{ t('duplicate') }}
								</ShadDropdownMenuItem>
								<ShadDropdownMenuSeparator class="bg-border" />
								<ShadDropdownMenuItem data-testid="gateway-model-delete" class="text-destructive focus:bg-destructive/10" @click="pendingDelete = model">
									<Trash2 class="mr-2 h-4 w-4" />
									{{ t('delete') }}
								</ShadDropdownMenuItem>
							</template>
						</ShadDropdownMenuContent>
					</ShadDropdownMenu>
				</div>
			</div>
		</template>

		<DeveloperGatewayDeleteDialog :model="pendingDelete" @close="pendingDelete = null" @deleted="onDeleted" />
	</SettingsPage>
</template>

<script setup lang="ts">
definePageMeta({titleKey: 'developer.nav.gateway_models', titleFallback: 'Gateway Models'});

import {Copy, CopyPlus, Eye, MoreHorizontal, Network, Pencil, Plus, Trash2} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {useGatewayModelsStore} from '~/stores/gatewayModelsStore';
import {ADMIN_DEVELOPER_MODELS_EDIT} from '~/types/generated/permissions';
import type {AdminGatewayModelResponse} from '~/types/generated/AdminGatewayModelResponse';
import type {GatewayAliasesResponse} from '~/types/generated/GatewayAliasesResponse';

const store = useMainStore();
const gatewayModels = useGatewayModelsStore();
const router = useRouter();
const t = (key: string, args?: Record<string, string | number>) => store.getTranslation(`gateway_models.${key}`, args);
const MAX_NAME_LENGTH = 200;

const pendingDelete = ref<AdminGatewayModelResponse | null>(null);
const TABS = ['models', 'aliases'] as const;
const tab = ref<(typeof TABS)[number]>('models');
const canEdit = computed(() => store.hasPermission(ADMIN_DEVELOPER_MODELS_EDIT));

function summary(model: AdminGatewayModelResponse): string {
	const providers = new Set(model.targets.map(target => target.provider_name)).size;
	return t('summary', {targets: model.targets.length, providers});
}

async function load() {
	try {
		await gatewayModels.ensureModels();
	} catch (e: any) {
		gatewayModels.loaded = true;
		store.toast(t('load_error'), {type: 'error', description: errorMessage(e, '')});
	}
}

watch(tab, async value => {
	if (value !== 'aliases') return;
	try {
		await gatewayModels.ensureModelAliases();
	} catch (e: any) {
		gatewayModels.aliasesLoaded = true;
		store.toast(t('load_error'), {type: 'error', description: errorMessage(e, '')});
	}
});

function applyAliases(aliases: GatewayAliasesResponse) {
	gatewayModels.applyAliases(aliases);
}

function onDeleted() {
	if (pendingDelete.value) gatewayModels.removeModel(pendingDelete.value.id);
	pendingDelete.value = null;
}

async function setEnabled(model: AdminGatewayModelResponse, enabled: boolean) {
	try {
		const saved = await setGatewayModelEnabled(model.id, enabled);
		gatewayModels.upsertModel(saved);
		store.toast(t(enabled ? 'enabled_toast' : 'disabled_toast'), {type: 'success'});
	} catch (e: any) {
		store.toast(t('error.save'), {type: 'error', description: gatewayModelError(e)});
	}
}

async function duplicate(model: AdminGatewayModelResponse) {
	const taken = new Set(gatewayModels.models.flatMap(other => [other.name, ...other.aliases].map(name => name.toLowerCase())));
	const copy = (suffix: string) => [...model.name].slice(0, MAX_NAME_LENGTH - suffix.length).join('') + suffix;
	let name = copy('-copy');
	for (let n = 2; taken.has(name.toLowerCase()); n++) name = copy(`-copy-${n}`);
	try {
		const saved = await saveGatewayModel(null, {...gatewayModelRequest(model), name, aliases: [], enabled: false});
		gatewayModels.upsertModel(saved);
		router.push(`/developer/gateway-models/${saved.id}`);
	} catch (e: any) {
		store.toast(t('error.save'), {type: 'error', description: gatewayModelError(e)});
	}
}

onMounted(load);
</script>
