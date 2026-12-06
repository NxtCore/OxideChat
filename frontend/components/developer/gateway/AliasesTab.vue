<template>
	<div class="space-y-4">
		<p class="text-sm text-muted-foreground">{{ t('aliases_tab_hint') }}</p>

		<form v-if="canEdit" class="flex flex-col gap-2 sm:flex-row" data-testid="gateway-alias-add" @submit.prevent="add">
			<ShadInput
				v-model="draft"
				class="font-mono sm:flex-1"
				spellcheck="false"
				autocomplete="off"
				data-testid="gateway-alias-new"
				:placeholder="t('alias_new_placeholder')"
			/>
			<ShadSelect v-model="draftTarget">
				<ShadSelectTrigger class="sm:w-64" data-testid="gateway-alias-new-target"
					><ShadSelectValue :placeholder="t('alias_target_placeholder')"
				/></ShadSelectTrigger>
				<ShadSelectContent>
					<ShadSelectItem v-for="model in models" :key="model.id" :value="model.id" class="font-mono">{{ model.name }}</ShadSelectItem>
				</ShadSelectContent>
			</ShadSelect>
			<ShadButton type="submit" :disabled="busy || !draft.trim() || !draftTarget" data-testid="gateway-alias-add-submit">
				<Plus class="h-4 w-4" />
				{{ t('alias_add') }}
			</ShadButton>
		</form>

		<p
			v-if="aliases.length === 0"
			class="rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted-foreground"
			data-testid="gateway-aliases-empty"
		>
			{{ t('aliases_empty') }}
		</p>
		<div v-else class="overflow-hidden rounded-lg border border-border">
			<table class="w-full text-sm">
				<thead class="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
					<tr>
						<th class="px-3 py-2 font-medium">{{ t('alias_column') }}</th>
						<th class="px-3 py-2 font-medium">{{ t('alias_target') }}</th>
						<th v-if="canEdit" class="w-10" />
					</tr>
				</thead>
				<tbody>
					<tr v-for="row in aliases" :key="row.alias" class="border-b border-border/60 last:border-b-0" data-testid="gateway-alias-row" :data-alias="row.alias">
						<td class="px-3 py-2 font-mono">{{ row.alias }}</td>
						<td class="px-3 py-2">
							<ShadSelect v-if="canEdit" :model-value="row.model.id" :disabled="busy" @update:model-value="id => setAlias(row.alias, String(id))">
								<ShadSelectTrigger class="h-8 w-full font-mono sm:w-64" data-testid="gateway-alias-target"><ShadSelectValue /></ShadSelectTrigger>
								<ShadSelectContent>
									<ShadSelectItem v-for="model in models" :key="model.id" :value="model.id" class="font-mono">{{ model.name }}</ShadSelectItem>
								</ShadSelectContent>
							</ShadSelect>
							<span v-else class="font-mono">{{ row.model.name }}</span>
						</td>
						<td v-if="canEdit" class="px-2 py-2">
							<ShadButton
								variant="ghost"
								size="icon"
								class="h-7 w-7"
								:disabled="busy"
								:aria-label="t('alias_remove', {alias: row.alias})"
								data-testid="gateway-alias-remove"
								@click="setAlias(row.alias, null)"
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
import {Plus, Trash2} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import type {AdminGatewayModelResponse} from '~/types/generated/AdminGatewayModelResponse';

const props = defineProps<{models: AdminGatewayModelResponse[]; canEdit: boolean}>();
const emit = defineEmits<{update: [models: AdminGatewayModelResponse[]]}>();

const store = useMainStore();
const t = (key: string, args?: Record<string, string | number>) => store.getTranslation(`gateway_models.${key}`, args);

const draft = ref('');
const draftTarget = ref<string | undefined>();
const busy = ref(false);

const aliases = computed(() => props.models.flatMap(model => model.aliases.map(alias => ({alias, model}))).sort((a, b) => a.alias.localeCompare(b.alias)));

async function setAlias(alias: string, gatewayModelId: string | null) {
	busy.value = true;
	try {
		emit('update', await setGatewayModelAlias(alias, gatewayModelId));
		const name = props.models.find(model => model.id === gatewayModelId)?.name ?? '';
		store.toast(gatewayModelId ? t('alias_moved', {alias, name}) : t('alias_removed', {alias}), {type: 'success'});
		return true;
	} catch (e: any) {
		store.toast(t('error.save'), {type: 'error', description: gatewayModelError(e)});
		return false;
	} finally {
		busy.value = false;
	}
}

async function add() {
	if (draftTarget.value && (await setAlias(draft.value.trim(), draftTarget.value))) draft.value = '';
}
</script>
