<template>
	<SettingsPage class="!p-0" :title="isNew ? t('new_title') : form.name || t('title')" :description="t('editor_description')" :form="settingsForm">
		<template #leading>
			<ShadButton
				variant="ghost"
				size="icon"
				class="shrink-0"
				data-testid="gateway-model-back"
				:aria-label="t('back')"
				@click="router.push('/developer/gateway-models')"
			>
				<ArrowLeft class="h-4 w-4" />
			</ShadButton>
		</template>
		<template v-if="!loading && !notFound && !loadFailed" #actions>
			<label class="flex items-center gap-2 text-sm" :title="t('enabled_hint')">
				<span class="font-medium text-foreground">{{ t('enabled') }}</span>
				<ShadSwitch v-model:model-value="form.enabled" :disabled="!canEdit || settingsForm.saving" data-testid="gateway-model-enabled-switch" />
			</label>
			<ShadButton v-if="!isNew && canEdit" variant="outline" data-testid="gateway-model-editor-delete" @click="deleteOpen = true">
				<Trash2 class="h-4 w-4" />
				{{ t('delete') }}
			</ShadButton>
		</template>

		<div v-if="loading" class="flex items-center justify-center py-12 text-muted-foreground">
			<Loader2 class="h-6 w-6 animate-spin" />
		</div>
		<p v-else-if="notFound || loadFailed" class="py-12 text-center text-muted-foreground">{{ notFound ? t('not_found') : t('load_error') }}</p>

		<fieldset v-else :disabled="!canEdit || settingsForm.saving" class="max-w-3xl space-y-8">
			<section class="space-y-4">
				<div class="space-y-1.5">
					<ShadLabel for="gateway-model-name">{{ t('name') }}</ShadLabel>
					<ShadInput
						id="gateway-model-name"
						v-model="form.name"
						class="font-mono"
						spellcheck="false"
						autocomplete="off"
						data-testid="gateway-model-name"
						:placeholder="t('name_placeholder')"
					/>
					<p class="text-xs text-muted-foreground">{{ t('name_hint') }}</p>
				</div>

				<div class="space-y-1.5">
					<ShadLabel for="gateway-model-alias">{{ t('aliases') }}</ShadLabel>
					<div
						class="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1.5 focus-within:ring-2 focus-within:ring-ring"
					>
						<span
							v-for="(alias, index) in form.aliases"
							:key="alias"
							class="inline-flex items-center gap-1 rounded bg-muted py-0.5 pl-1.5 pr-0.5 font-mono text-xs"
							data-testid="gateway-model-alias-chip"
						>
							{{ alias }}
							<button
								type="button"
								class="inline-flex size-6 min-h-6 min-w-6 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
								:aria-label="t('alias_remove', {alias})"
								@click="form.aliases.splice(index, 1)"
							>
								<X class="h-3 w-3" aria-hidden="true" />
							</button>
						</span>
						<input
							id="gateway-model-alias"
							v-model="aliasDraft"
							class="h-6 min-w-32 flex-1 bg-transparent font-mono text-sm outline-none"
							spellcheck="false"
							autocomplete="off"
							data-testid="gateway-model-alias-input"
							:placeholder="t('alias_placeholder')"
							@keydown.enter.prevent="addAlias"
							@blur="addAlias"
						/>
					</div>
					<p class="text-xs text-muted-foreground">{{ t('aliases_hint') }}</p>
				</div>

				<div
					v-if="shadowed.length"
					class="flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground"
					data-testid="gateway-model-shadows"
				>
					<Info class="mt-0.5 h-4 w-4 shrink-0" />
					<span>{{ t('shadows', {names: shadowed.join(', ')}) }}</span>
				</div>

			</section>

			<section class="space-y-3">
				<div>
					<h3 class="text-base font-semibold text-foreground">{{ t('targets') }}</h3>
					<p class="text-xs text-muted-foreground">{{ t('targets_hint') }}</p>
				</div>

				<p
					v-if="form.targets.length === 0"
					class="rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted-foreground"
					data-testid="gateway-model-targets-empty"
				>
					{{ t('targets_empty') }}
				</p>

				<SettingsSortableList :items="form.targets" :item-key="target => target.uid" :disabled="!canEdit">
					<template #default="{item: target, index}">
						<div v-if="index > 0" class="-mt-1 mb-1 flex justify-center">
							<button
								type="button"
								class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-colors"
								:class="target.share ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:text-foreground'"
								:aria-pressed="target.share"
								:data-testid="`gateway-model-share-${index}`"
								@click="target.share = !target.share"
							>
								<component :is="target.share ? Split : ArrowDown" class="h-3 w-3" />
								{{ t(target.share ? 'share_on' : 'share_off') }}
							</button>
						</div>
						<div
							class="flex items-center gap-2 rounded-lg border border-border bg-card p-3"
							data-testid="gateway-model-target"
							:data-model="target.public_id"
						>
							<span class="drag-handle cursor-grab touch-none text-muted-foreground" :title="t('drag')">
								<GripVertical class="h-4 w-4" />
							</span>
							<span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{{
								tierOf(index) + 1
							}}</span>
							<div class="min-w-0 flex-1">
								<p class="truncate text-sm font-medium text-foreground">{{ target.display_name }}</p>
								<p class="truncate font-mono text-xs text-muted-foreground">{{ target.public_id }}</p>
							</div>
							<span
								v-if="coolingDown.has(target.model_id)"
								class="rounded-md border border-destructive/40 bg-destructive/10 px-1.5 py-0.5 text-xs text-destructive"
								:title="t('cooling_down_hint')"
								data-testid="gateway-model-cooling-down"
								>{{ t('cooling_down') }}</span
							>
							<span v-if="target.model_type" class="rounded-md border border-border px-1.5 py-0.5 text-xs text-muted-foreground">{{
								store.getTranslation(`developer.model_type.${target.model_type}`)
							}}</span>
							<div v-if="sharesLoad(index)" class="flex items-center gap-1.5">
								<ShadLabel :for="`gateway-model-weight-${index}`" class="text-xs text-muted-foreground">{{ t('weight') }}</ShadLabel>
								<ShadInput
									:id="`gateway-model-weight-${index}`"
									v-model.number="target.weight"
									type="number"
									min="1"
									max="1000"
									class="h-8 w-20"
									:data-testid="`gateway-model-weight-${index}`"
								/>
							</div>
							<ShadButton
								variant="ghost"
								size="icon"
								type="button"
								class="h-7 w-7"
								:disabled="index === 0"
								:aria-label="t('move_up')"
								@click="move(index, -1)"
							>
								<ArrowUp class="h-3.5 w-3.5" />
							</ShadButton>
							<ShadButton
								variant="ghost"
								size="icon"
								type="button"
								class="h-7 w-7"
								:disabled="index === form.targets.length - 1"
								:aria-label="t('move_down')"
								@click="move(index, 1)"
							>
								<ArrowDown class="h-3.5 w-3.5" />
							</ShadButton>
							<ShadButton
								variant="ghost"
								size="icon"
								type="button"
								class="h-7 w-7"
								:aria-label="t('target_remove')"
								data-testid="gateway-model-target-remove"
								@click="form.targets.splice(index, 1)"
							>
								<Trash2 class="h-3.5 w-3.5" />
							</ShadButton>
						</div>
					</template>
				</SettingsSortableList>

				<div v-if="canEdit && form.targets.length < MAX_TARGETS" data-testid="gateway-model-target-add">
					<SettingsDefaultModelPicker
						:model-value="picking"
						:endpoint="adminModelsPath"
						:selected-model-endpoint="adminModelsPath"
						value-mode="uuid"
						:placeholder="t('target_add')"
						@update:model-value="value => (picking = value)"
						@selected="addTarget"
					/>
				</div>
			</section>

			<section class="space-y-4">
				<div>
					<h3 class="text-base font-semibold text-foreground">{{ t('reliability') }}</h3>
					<p class="text-xs text-muted-foreground">{{ t('reliability_hint') }}</p>
				</div>
				<div class="grid gap-4 sm:grid-cols-2">
					<div class="space-y-1.5">
						<ShadLabel for="gateway-model-retries">{{ t('retries') }}</ShadLabel>
						<ShadInput id="gateway-model-retries" v-model.number="form.retries" type="number" min="0" max="5" data-testid="gateway-model-retries" />
					</div>
					<div class="space-y-1.5">
						<ShadLabel for="gateway-model-timeout">{{ t('timeout') }}</ShadLabel>
						<ShadInput
							id="gateway-model-timeout"
							v-model="form.timeout_seconds"
							type="number"
							min="1"
							max="600"
							:placeholder="t('timeout_none')"
							data-testid="gateway-model-timeout"
						/>
					</div>
				</div>
			</section>
		</fieldset>

		<DeveloperGatewayDeleteDialog :model="deleteOpen ? saved : null" @close="deleteOpen = false" @deleted="router.push('/developer/gateway-models')" />
	</SettingsPage>
</template>

<script setup lang="ts">
import {ArrowDown, ArrowLeft, ArrowUp, GripVertical, Info, Loader2, Split, Trash2, X} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {ADMIN_DEVELOPER_MODELS_EDIT} from '~/types/generated/permissions';
import type {AdminGatewayModelResponse} from '~/types/generated/AdminGatewayModelResponse';
import type {ModelListAdmin} from '~/types/generated/ModelListAdmin';
import type {SaveGatewayModelRequest} from '~/types/generated/SaveGatewayModelRequest';

definePageMeta({
	titleKey: 'developer.nav.gateway_models',
	titleFallback: 'Gateway Model',key: route => route.fullPath});

interface TargetRow {
	uid: string;
	model_id: string;
	display_name: string;
	public_id: string;
	model_type: string | null;
	weight: number;
	/** Shares the load with the target above instead of being its fallback. */
	share: boolean;
}

const MAX_TARGETS = 16;

const store = useMainStore();
const route = useRoute();
const router = useRouter();
const t = (key: string, args?: Record<string, string | number>) => store.getTranslation(`gateway_models.${key}`, args);

const id = route.params.id as string;
const isNew = id === 'new';
const canEdit = computed(() => store.hasPermission(ADMIN_DEVELOPER_MODELS_EDIT));
const loading = ref(!isNew);
const notFound = ref(false);
const loadFailed = ref(false);
const deleteOpen = ref(false);
const saved = ref<AdminGatewayModelResponse | null>(null);
const aliasDraft = ref('');
/** The model just picked in the add picker, until it is added as a target. */
const picking = ref<string | null>(null);

const form = reactive({
	name: '',
	enabled: true,
	retries: 0,
	timeout_seconds: '' as number | string,
	aliases: [] as string[],
	targets: [] as TargetRow[],
});

const shadowed = computed(() => {
	const names = new Set([form.name, ...form.aliases].map(name => name.toLowerCase()));
	return (saved.value?.shadows ?? []).filter(name => names.has(name.toLowerCase()));
});

function tierOf(index: number): number {
	return form.targets.slice(1, index + 1).filter(target => !target.share).length;
}

function sharesLoad(index: number): boolean {
	return form.targets.some((other, at) => at !== index && tierOf(at) === tierOf(index));
}

function addAlias() {
	const alias = aliasDraft.value.trim();
	aliasDraft.value = '';
	if (alias && !form.aliases.some(other => other.toLowerCase() === alias.toLowerCase())) form.aliases.push(alias);
}

const coolingDown = computed(() => new Set(saved.value?.targets.filter(target => target.cooling_down).map(target => target.model_id) ?? []));

function addTarget(model: unknown) {
	const picked = model as ModelListAdmin | null;
	if (!picked) return;
	picking.value = null;
	if (form.targets.some(target => target.model_id === picked.id)) return;
	form.targets.push({
		uid: crypto.randomUUID(),
		model_id: picked.id,
		display_name: picked.display_name,
		public_id: picked.provider?.name ? `${picked.provider.name} · ${picked.model_id}` : picked.model_id,
		model_type: null,
		weight: 1,
		share: false,
	});
}

function move(index: number, step: number) {
	const [target] = form.targets.splice(index, 1);
	if (target) form.targets.splice(index + step, 0, target);
}

function applySaved(model: AdminGatewayModelResponse) {
	saved.value = model;
	form.name = model.name;
	form.enabled = model.enabled;
	form.retries = model.retries;
	form.timeout_seconds = model.first_chunk_timeout_ms === null ? '' : model.first_chunk_timeout_ms / 1000;
	form.aliases = [...model.aliases];
	form.targets = model.targets.map((target, index) => ({
		uid: target.model_id,
		model_id: target.model_id,
		display_name: target.display_name,
		public_id: target.public_model_id,
		model_type: target.model_type,
		weight: target.weight,
		share: index > 0 && target.priority === model.targets[index - 1]?.priority,
	}));
}

function buildRequest(): SaveGatewayModelRequest {
	const seconds = form.timeout_seconds === '' ? null : Number(form.timeout_seconds);
	return {
		name: form.name.trim(),
		enabled: form.enabled,
		retries: Number(form.retries) || 0,
		first_chunk_timeout_ms: seconds === null ? null : Math.round(seconds * 1000),
		aliases: [...form.aliases],
		targets: form.targets.map((target, index) => ({
			model_id: target.model_id,
			priority: tierOf(index),
			weight: sharesLoad(index) ? Number(target.weight) || 1 : 1,
		})),
	};
}

async function save() {
	try {
		const model = await saveGatewayModel(isNew ? null : id, buildRequest());
		if (isNew) {
			settingsForm.markSaved();
			await router.replace(`/developer/gateway-models/${model.id}`);
			return;
		}
		applySaved(model);
	} catch (e: any) {
		throw new Error(gatewayModelError(e));
	}
}

const settingsForm = useSettingsForm({
	value: () => form,
	restore: value => Object.assign(form, value),
	savedKey: 'gateway_models.saved',
	errorKey: 'gateway_models.error.save',
	canEdit: () => canEdit.value,
	validate: () => {
		if (!form.name.trim()) return 'gateway_models.error.invalid_name';
		if (form.targets.length === 0) return 'gateway_models.error.target_count';
		return null;
	},
	save,
});

onMounted(async () => {
	if (isNew) return;
	try {
		applySaved(await getGatewayModel(id));
		settingsForm.markSaved();
	} catch (e: any) {
		notFound.value = e?.statusCode === 404;
		loadFailed.value = !notFound.value;
	} finally {
		loading.value = false;
	}
});
</script>
