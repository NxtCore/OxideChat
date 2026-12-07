<template>
	<ShadDialog :open="!!model" @update:open="open => !open && !deleting && emit('close')">
		<ShadDialogContent>
			<ShadDialogHeader>
				<ShadDialogTitle>{{ store.getTranslation('gateway_models.delete_title', {name: model?.name ?? ''}) }}</ShadDialogTitle>
				<ShadDialogDescription>{{ store.getTranslation('gateway_models.delete_description') }}</ShadDialogDescription>
			</ShadDialogHeader>
			<ShadDialogFooter>
				<ShadButton variant="outline" :disabled="deleting" @click="emit('close')">{{ store.getTranslation('common.cancel') }}</ShadButton>
				<ShadButton variant="destructive" data-testid="gateway-model-delete-confirm" :disabled="deleting" @click="confirm">
					<Loader2 v-if="deleting" class="h-4 w-4 animate-spin" />
					{{ store.getTranslation('gateway_models.delete') }}
				</ShadButton>
			</ShadDialogFooter>
		</ShadDialogContent>
	</ShadDialog>
</template>

<script setup lang="ts">
import {Loader2} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import type {AdminGatewayModelResponse} from '~/types/generated/AdminGatewayModelResponse';

const props = defineProps<{model: AdminGatewayModelResponse | null}>();
const emit = defineEmits<{close: []; deleted: []}>();

const store = useMainStore();
const deleting = ref(false);

async function confirm() {
	if (!props.model) return;
	deleting.value = true;
	try {
		await deleteGatewayModel(props.model.id);
		store.toast(store.getTranslation('gateway_models.deleted'), {type: 'success'});
		emit('deleted');
		emit('close');
	} catch (e: any) {
		store.toast(store.getTranslation('gateway_models.error.delete'), {type: 'error', description: errorMessage(e, '')});
	} finally {
		deleting.value = false;
	}
}
</script>
