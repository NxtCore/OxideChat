<template>
	<ShadDialog :open="open" @update:open="emit('update:open', $event)">
		<ShadDialogContent class="max-h-[90dvh] overflow-y-auto sm:max-w-[600px]">
			<ShadDialogHeader>
				<ShadDialogTitle>{{ store.getTranslation('developer.limits.title') }}</ShadDialogTitle>
				<ShadDialogDescription>{{ store.getTranslation('developer.limits.description', {name: apiKey?.name ?? ''}) }}</ShadDialogDescription>
			</ShadDialogHeader>
			<div v-if="loading" class="flex justify-center py-8 text-muted-foreground"><Loader2 class="h-5 w-5 animate-spin" /></div>
			<div v-else class="space-y-3 py-2">
				<DeveloperRateLimitRulesEditor v-model="rules" />
			</div>
			<ShadDialogFooter>
				<ShadButton variant="outline" @click="emit('update:open', false)">{{ store.getTranslation('common.cancel') }}</ShadButton>
				<ShadButton :disabled="loading || saving" @click="save">
					<Loader2 v-if="saving" class="h-4 w-4 animate-spin" />
					{{ store.getTranslation('common.save') }}
				</ShadButton>
			</ShadDialogFooter>
		</ShadDialogContent>
	</ShadDialog>
</template>

<script setup lang="ts">
import {Loader2} from 'lucide-vue-next';
import {useMainStore} from '@/stores';
import {useDeveloperStore} from '@/stores/developerStore';
import type {DeveloperKey, DeveloperKeyRule} from '~/types/developer';

const props = defineProps<{open: boolean; apiKey: DeveloperKey | null}>();
const emit = defineEmits<{'update:open': [value: boolean]}>();

const store = useMainStore();
const developer = useDeveloperStore();
const rules = ref<DeveloperKeyRule[]>([]);
const loading = ref(false);
const saving = ref(false);

watch(
	() => props.open,
	async (value) => {
		if (!value || !props.apiKey) return;
		loading.value = true;
		rules.value = [];
		try {
			rules.value = await developer.getLimits(props.apiKey.id);
		} catch (e: any) {
			store.toast(store.getTranslation('developer.limits.load_error'), {type: 'error', description: errorMessage(e, '')});
			emit('update:open', false);
		} finally {
			loading.value = false;
		}
	}
);

async function save() {
	if (!props.apiKey) return;
	saving.value = true;
	try {
		await developer.setLimits(props.apiKey.id, rules.value);
		store.toast(store.getTranslation('developer.limits.saved'), {type: 'success'});
		emit('update:open', false);
	} catch (e: any) {
		store.toast(store.getTranslation('developer.limits.save_error'), {type: 'error', description: errorMessage(e, '')});
	} finally {
		saving.value = false;
	}
}
</script>
