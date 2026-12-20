<template>
	<DeveloperCreateKeyDialog v-model:open="dialogs.createOpen.value" :service-account="serviceAccount" @created="dialogs.onCreated" />
	<DeveloperRotateKeyDialog
		:open="!!dialogs.rotateTarget.value"
		:api-key="dialogs.rotateTarget.value"
		@update:open="dialogs.rotateTarget.value = null"
		@rotated="dialogs.onRotated"
	/>
	<DeveloperKeyLimitsDialog :open="!!dialogs.limitsTarget.value" :api-key="dialogs.limitsTarget.value" @update:open="dialogs.limitsTarget.value = null" />
	<DeveloperKeyBudgetDialog :open="!!dialogs.budgetTarget.value" :api-key="dialogs.budgetTarget.value" @update:open="dialogs.budgetTarget.value = null" />
	<DeveloperKeyRevealDialog
		v-model:open="dialogs.revealOpen.value"
		:token="dialogs.revealToken.value"
		:title="dialogs.revealTitle.value"
		:previous-expires-at="dialogs.revealPreviousExpiry.value"
	/>

	<ShadDialog :open="!!dialogs.revokeTarget.value" @update:open="dialogs.revokeTarget.value = null">
		<ShadDialogContent class="sm:max-w-[440px]">
			<ShadDialogHeader>
				<ShadDialogTitle>{{ store.getTranslation('developer.revoke.title') }}</ShadDialogTitle>
				<ShadDialogDescription>{{ store.getTranslation('developer.revoke.description', {name: dialogs.revokeTarget.value?.name ?? ''}) }}</ShadDialogDescription>
			</ShadDialogHeader>
			<ShadDialogFooter>
				<ShadButton variant="outline" @click="dialogs.revokeTarget.value = null">{{ store.getTranslation('common.cancel') }}</ShadButton>
				<ShadButton variant="destructive" @click="dialogs.revoke">{{ store.getTranslation('developer.keys.revoke') }}</ShadButton>
			</ShadDialogFooter>
		</ShadDialogContent>
	</ShadDialog>
</template>

<script setup lang="ts">
import {useMainStore} from '@/stores';
import type {DeveloperKeyDialogsState} from '~/composables/useDeveloperKeyDialogs';

defineProps<{
	dialogs: DeveloperKeyDialogsState;
	serviceAccount?: boolean;
}>();

const store = useMainStore();
</script>
