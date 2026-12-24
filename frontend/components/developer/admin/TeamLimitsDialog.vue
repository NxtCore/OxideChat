<template>
	<ShadDialog :open="open" @update:open="emit('update:open', $event)">
		<ShadDialogContent class="max-h-[90dvh] overflow-y-auto sm:max-w-[640px]">
			<ShadDialogHeader>
				<ShadDialogTitle>{{ store.getTranslation('developer.admin.teams.limits_title', {name: team?.name ?? ''}) }}</ShadDialogTitle>
				<ShadDialogDescription>{{ store.getTranslation('developer.admin.teams.limits_description') }}</ShadDialogDescription>
			</ShadDialogHeader>
			<div class="space-y-3 py-2">
				<div class="space-y-1.5">
					<ShadLabel>{{ store.getTranslation('developer.admin.teams.concurrency') }}</ShadLabel>
					<ShadInput v-model="concurrency" type="number" min="1" :placeholder="store.getTranslation('developer.admin.detail.no_cap')" />
				</div>
				<DeveloperRateLimitRulesEditor v-model="rules" />
				<div class="space-y-1.5">
					<ShadLabel>{{ store.getTranslation('developer.admin.reason') }}</ShadLabel>
					<ShadTextarea v-model="reason" rows="2" maxlength="500" :placeholder="store.getTranslation('developer.admin.reason_placeholder')" />
				</div>
			</div>
			<ShadDialogFooter>
				<ShadButton variant="outline" @click="emit('update:open', false)">{{ store.getTranslation('common.cancel') }}</ShadButton>
				<ShadButton :disabled="saving" @click="save">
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
import {useGatewayAdminStore} from '@/stores/gatewayAdminStore';
import {errorMessage} from '~/utils/format';
import type {DeveloperKeyRule} from '~/types/developer';
import type {AdminTeam} from '~/types/gatewayAdmin';

const props = defineProps<{open: boolean; team: AdminTeam | null}>();
const emit = defineEmits<{'update:open': [value: boolean]; saved: [team: AdminTeam]}>();

const store = useMainStore();
const admin = useGatewayAdminStore();
const rules = ref<DeveloperKeyRule[]>([]);
const concurrency = ref('');
const reason = ref('');
const saving = ref(false);

watch(
	() => props.open,
	value => {
		if (!value || !props.team) return;
		rules.value = props.team.rules.map(rule => ({...rule}));
		concurrency.value = props.team.max_concurrent_requests === null ? '' : String(props.team.max_concurrent_requests);
		reason.value = '';
	}
);

async function save() {
	if (!props.team) return;
	saving.value = true;
	try {
		const cap = concurrency.value === '' ? null : Number(concurrency.value);
		const updated = await admin.setTeamLimits(props.team.id, rules.value, cap, reason.value.trim());
		store.toast(store.getTranslation('developer.admin.teams.limits_saved'), {type: 'success'});
		emit('saved', updated);
		emit('update:open', false);
	} catch (e: any) {
		store.toast(store.getTranslation('developer.admin.teams.limits_error'), {type: 'error', description: errorMessage(e, '')});
	} finally {
		saving.value = false;
	}
}
</script>
