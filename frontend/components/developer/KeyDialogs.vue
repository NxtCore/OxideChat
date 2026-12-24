<template>
	<DeveloperCreateKeyDialog v-model:open="dialogs.createOpen" :service-account="serviceAccount" @created="dialogs.onCreated" />
	<DeveloperRotateKeyDialog
		:open="!!dialogs.rotateTarget"
		:api-key="dialogs.rotateTarget"
		@update:open="dialogs.rotateTarget = null"
		@rotated="dialogs.onRotated"
	/>
	<DeveloperKeyLimitsDialog :open="!!dialogs.limitsTarget" :api-key="dialogs.limitsTarget" @update:open="dialogs.limitsTarget = null" />
	<DeveloperKeyBudgetDialog :open="!!dialogs.budgetTarget" :api-key="dialogs.budgetTarget" @update:open="dialogs.budgetTarget = null" />
	<DeveloperKeyRevealDialog
		v-model:open="dialogs.revealOpen"
		:token="dialogs.revealToken"
		:title="dialogs.revealTitle"
		:previous-expires-at="dialogs.revealPreviousExpiry"
	/>

	<ShadDialog :open="!!dialogs.revokeTarget" @update:open="dialogs.revokeTarget = null">
		<ShadDialogContent class="sm:max-w-[440px]">
			<ShadDialogHeader>
				<ShadDialogTitle>{{ store.getTranslation('developer.revoke.title') }}</ShadDialogTitle>
				<ShadDialogDescription>{{ store.getTranslation('developer.revoke.description', {name: dialogs.revokeTarget?.name ?? ''}) }}</ShadDialogDescription>
			</ShadDialogHeader>
			<ShadDialogFooter>
				<ShadButton variant="outline" @click="dialogs.revokeTarget = null">{{ store.getTranslation('common.cancel') }}</ShadButton>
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
