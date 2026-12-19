<template>
	<div class="space-y-2" data-testid="provider-models">
		<div v-for="(model, index) in models" :key="index" class="space-y-2 rounded-md border border-border p-2" :data-testid="`provider-model-${index}`">
			<div class="flex items-center gap-2">
				<ShadInput
					v-model="model.id"
					type="text"
					class="font-mono text-xs"
					:placeholder="store.getTranslation('settings.providers.models_id')"
					:aria-label="store.getTranslation('settings.providers.models_id')"
					:data-testid="`provider-model-id-${index}`"
				/>
				<ShadInput
					v-model="model.alias"
					type="text"
					class="font-mono text-xs"
					:placeholder="store.getTranslation('settings.providers.models_alias')"
					:aria-label="store.getTranslation('settings.providers.models_alias')"
					:data-testid="`provider-model-alias-${index}`"
				/>
				<ShadButton variant="ghost" size="icon" class="h-8 w-8 shrink-0" :aria-label="store.getTranslation('settings.providers.models_remove')" @click="remove(index)">
					<Trash2 class="h-4 w-4" />
				</ShadButton>
			</div>
			<ShadDropdownMenu>
				<ShadDropdownMenuTrigger as-child>
					<ShadButton variant="outline" size="sm" class="h-auto min-h-8 w-full justify-between font-normal" :data-testid="`provider-model-features-${index}`">
						<span class="flex flex-wrap gap-1">
							<ShadBadge v-for="code in features(model)" :key="code" variant="secondary">{{ code }}</ShadBadge>
							<span v-if="!features(model).length" class="text-muted-foreground">{{ store.getTranslation('settings.providers.models_features') }}</span>
						</span>
						<ChevronDown class="h-4 w-4 shrink-0 opacity-50" />
					</ShadButton>
				</ShadDropdownMenuTrigger>
				<ShadDropdownMenuContent class="max-h-80 w-(--reka-dropdown-menu-trigger-width) overflow-y-auto" align="start">
					<template v-for="(group, groupIndex) in groups" :key="group.field">
						<ShadDropdownMenuSeparator v-if="groupIndex" />
						<ShadDropdownMenuLabel class="text-xs text-muted-foreground">{{ store.getTranslation(group.label) }}</ShadDropdownMenuLabel>
						<ShadDropdownMenuCheckboxItem
							v-for="code in group.codes"
							:key="code"
							:model-value="model[group.field].includes(code)"
							@select.prevent
							@update:model-value="checked => toggle(model, group.field, code, checked === true)"
						>
							<span class="font-mono text-xs">{{ code }}</span>
						</ShadDropdownMenuCheckboxItem>
					</template>
				</ShadDropdownMenuContent>
			</ShadDropdownMenu>
			<div class="space-y-1">
				<ShadSelect :model-value="model.chat_protocol ?? 'default'" @update:model-value="value => (model.chat_protocol = value === 'default' ? null : (value as Protocol))">
					<ShadSelectTrigger class="h-8 w-full" :aria-label="store.getTranslation('settings.providers.models_protocol')" :data-testid="`provider-model-protocol-${index}`">
						<ShadSelectValue />
					</ShadSelectTrigger>
					<ShadSelectContent>
						<ShadSelectItem value="default">{{ store.getTranslation('settings.providers.models_protocol_default') }}</ShadSelectItem>
						<ShadSelectItem v-for="protocol in CHAT_PROTOCOLS" :key="protocol" :value="protocol">{{ store.getTranslation(`developer.protocol.${protocol}`) }}</ShadSelectItem>
					</ShadSelectContent>
				</ShadSelect>
				<p class="text-xs text-muted-foreground">{{ store.getTranslation('settings.providers.models_protocol_hint') }}</p>
			</div>
		</div>
		<ShadButton variant="outline" size="sm" class="gap-2" data-testid="provider-model-add" @click="add">
			<Plus class="h-4 w-4" />
			{{ store.getTranslation('settings.providers.models_add') }}
		</ShadButton>
	</div>
</template>

<script setup lang="ts">
import {Plus, Trash2, ChevronDown} from 'lucide-vue-next';
import {useMainStore} from '@/stores';
import type {FixedModel} from '~/types/generated/FixedModel';
import type {Protocol} from '~/types/generated/Protocol';
import {CHAT_PROTOCOLS} from '~/types/generated/protocols';
import {FIXED_MODEL_CAPABILITIES, FIXED_MODEL_INPUTS, FIXED_MODEL_OUTPUTS} from '~/utils/cloudProviders';

type Field = 'capabilities' | 'input_modalities' | 'output_modalities';

const store = useMainStore();
const models = defineModel<FixedModel[]>({required: true});

const groups: {field: Field; label: string; codes: string[]}[] = [
	{field: 'capabilities', label: 'settings.providers.models_capabilities', codes: FIXED_MODEL_CAPABILITIES},
	{field: 'input_modalities', label: 'settings.providers.models_inputs', codes: FIXED_MODEL_INPUTS},
	{field: 'output_modalities', label: 'settings.providers.models_outputs', codes: FIXED_MODEL_OUTPUTS},
];

const features = (model: FixedModel) => [...model.capabilities, ...model.input_modalities.filter(code => code !== 'TEXT').map(code => `${code} →`), ...model.output_modalities.filter(code => code !== 'TEXT').map(code => `→ ${code}`)];

function toggle(model: FixedModel, field: Field, code: string, checked: boolean) {
	const rest = model[field].filter(entry => entry !== code);
	model[field] = checked ? [...rest, code] : rest;
}

function add() {
	models.value = [...models.value, {id: '', alias: '', capabilities: [], input_modalities: [], output_modalities: []}];
}

function remove(index: number) {
	models.value = models.value.filter((_, position) => position !== index);
}
</script>
