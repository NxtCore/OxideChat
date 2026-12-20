<template>
	<div class="space-y-4">
		<p class="text-sm text-muted-foreground">{{ t('aliases_tab_hint') }}</p>

		<form v-if="canEdit" class="flex flex-col gap-2 sm:flex-row" data-testid="gateway-alias-add" @submit.prevent="add">
			<ShadInput
				v-model="draft"
				:disabled="busy"
				class="font-mono sm:flex-1"
				spellcheck="false"
				autocomplete="off"
				data-testid="gateway-alias-new"
				:aria-label="t('alias_column')"
				:placeholder="t('alias_new_placeholder')"
			/>
			<div class="sm:w-72" data-testid="gateway-alias-new-target">
				<SettingsDefaultModelPicker
					v-bind="pickerProps"
					:disabled="busy"
					:model-value="draftTarget?.model_id ?? null"
					:selected-label="draftTarget?.gateway_model_id ? nameOf(draftTarget.gateway_model_id) : undefined"
					@update:model-value="id => (draftTarget = id ? {model_id: id} : null)"
					@preset="id => (draftTarget = {gateway_model_id: id})"
				/>
			</div>
			<ShadButton type="submit" :disabled="busy || !draft.trim() || !draftTarget" data-testid="gateway-alias-add-submit">
				<Plus class="h-4 w-4" />
				{{ t('alias_add') }}
			</ShadButton>
		</form>

		<p
			v-if="rows.length === 0"
			class="rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted-foreground"
			data-testid="gateway-aliases-empty"
		>
			{{ t('aliases_empty') }}
		</p>
		<div v-else class="overflow-hidden rounded-lg border border-border">
			<table class="w-full text-sm">
				<caption class="sr-only">{{ t('tab_aliases') }}</caption>
				<thead class="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
					<tr>
						<th scope="col" class="px-3 py-2 font-medium">{{ t('alias_column') }}</th>
						<th scope="col" class="px-3 py-2 font-medium">{{ t('alias_target') }}</th>
						<th v-if="canEdit" scope="col" class="w-10"><span class="sr-only">{{ store.getTranslation('common.actions') }}</span></th>
					</tr>
				</thead>
				<tbody>
					<tr v-for="row in rows" :key="row.alias" class="border-b border-border/60 last:border-b-0" data-testid="gateway-alias-row" :data-alias="row.alias">
						<td class="px-3 py-2 font-mono">{{ row.alias }}</td>
						<td class="px-3 py-2">
							<div v-if="canEdit" class="sm:w-72" data-testid="gateway-alias-target">
								<SettingsDefaultModelPicker
									v-bind="pickerProps"
									:disabled="busy"
									:model-value="row.model_id"
									:selected-label="row.gateway_model_id ? nameOf(row.gateway_model_id) : undefined"
									@update:model-value="id => id && setAlias(row.alias, {model_id: id})"
									@preset="id => setAlias(row.alias, {gateway_model_id: id})"
								/>
							</div>
							<span v-else class="font-mono">{{ row.label }}</span>
						</td>
						<td v-if="canEdit" class="px-2 py-2">
							<ShadButton
								variant="ghost"
								size="icon"
								class="h-7 w-7"
								:disabled="busy"
								:aria-label="t('alias_remove', {alias: row.alias})"
								data-testid="gateway-alias-remove"
								@click="setAlias(row.alias, {})"
							>
								<Trash2 class="h-3.5 w-3.5" />
							</ShadButton>
						</td>
					</tr>
				</tbody>
			</table>
		</div>
	</div>
</template>

<script setup lang="ts">
import {Network, Plus, Trash2} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import type {AliasTarget} from '~/composables/api/gatewayModels';
import type {AdminGatewayModelResponse} from '~/types/generated/AdminGatewayModelResponse';
import type {GatewayAliasesResponse} from '~/types/generated/GatewayAliasesResponse';
import type {ModelAliasResponse} from '~/types/generated/ModelAliasResponse';

const props = defineProps<{models: AdminGatewayModelResponse[]; modelAliases: ModelAliasResponse[]; canEdit: boolean}>();
const emit = defineEmits<{update: [aliases: GatewayAliasesResponse]}>();

const store = useMainStore();
const t = (key: string, args?: Record<string, string | number>) => store.getTranslation(`gateway_models.${key}`, args);

const draft = ref('');
const draftTarget = ref<AliasTarget | null>(null);
const busy = ref(false);

const pickerProps = computed(() => ({
	endpoint: adminModelsPath,
	selectedModelEndpoint: adminModelsPath,
	valueMode: 'uuid' as const,
	placeholder: t('alias_target_placeholder'),
	presets: props.models.map(model => ({id: model.id, name: model.name})),
	presetsTitle: t('alias_section_gateway'),
	presetsIcon: Network,
	modelsTitle: t('alias_section_models'),
}));

const nameOf = (id: string) => props.models.find(model => model.id === id)?.name ?? '';

const rows = computed(() =>
	[
		...props.models.flatMap(model => model.aliases.map(alias => ({alias, gateway_model_id: model.id, model_id: null, label: model.name}))),
		...props.modelAliases.map(row => ({alias: row.alias, gateway_model_id: null, model_id: row.model_id, label: row.public_model_id})),
	].sort((a, b) => a.alias.localeCompare(b.alias)),
);

async function setAlias(alias: string, target: AliasTarget) {
	busy.value = true;
	try {
		const updated = await setGatewayModelAlias(alias, target);
		emit('update', updated);
		const name = target.gateway_model_id ? nameOf(target.gateway_model_id) : updated.model_aliases.find(row => row.alias === alias)?.public_model_id;
		store.toast(name ? t('alias_moved', {alias, name}) : t('alias_removed', {alias}), {type: 'success'});
		return true;
	} catch (e: any) {
		store.toast(t('error.save'), {type: 'error', description: gatewayModelError(e)});
		return false;
	} finally {
		busy.value = false;
	}
}

async function add() {
	const alias = draft.value.trim();
	if (rows.value.some(row => row.alias.toLowerCase() === alias.toLowerCase())) {
		store.toast(t('error.save'), {type: 'error', description: t('error.name_taken')});
		return;
	}
	if (draftTarget.value && (await setAlias(alias, draftTarget.value))) {
		draft.value = '';
		draftTarget.value = null;
	}
}
</script>
