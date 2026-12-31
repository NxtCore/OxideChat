import {View, Text} from 'nsh';
import {useEmit} from '../../../lib/vue';
import {DisabledArea} from '../../../ui/html';
import ConfigFileNotice from '../../settings/ConfigFileNotice';
import DeveloperRateLimitRulesEditor from '../RateLimitRulesEditor';
import {
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadLabel,
	ShadInput,
	ShadTextarea,
	ShadDialogFooter,
	ShadButton,
} from '../../../ui';
import {Loader2} from '../../../lib/icons';
import {useMainStore} from '../../../stores';
import {useGatewayAdminStore} from '../../../stores/gatewayAdminStore';
import {errorMessage} from '../../../utils/format';
import type {DeveloperKeyRule} from '../../../../legacy/types/developer';
import type {AdminTeam} from '../../../../legacy/types/gatewayAdmin';
import {ref, watch} from '../../../lib/vue';
import type {ComponentProps} from '../../../lib/vue';

export default function DeveloperAdminTeamLimitsDialog(props: {open: boolean; team: AdminTeam | null} & ComponentProps) {
	const emit = useEmit(props);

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

	return (
		<ShadDialog
			open={props.open}
			onUpdateOpen={($event: any) => {
				emit('update:open', $event);
			}}
		>
			<ShadDialogContent class='max-h-[90dvh] overflow-y-auto sm:max-w-[640px]'>
				<ShadDialogHeader>
					<ShadDialogTitle>
						<Text>{store.getTranslation('developer.admin.teams.limits_title', {name: props.team?.name ?? ''})}</Text>
					</ShadDialogTitle>
					<ShadDialogDescription>
						<Text>{store.getTranslation('developer.admin.teams.limits_description')}</Text>
					</ShadDialogDescription>
				</ShadDialogHeader>
				<View class='block space-y-3 py-2'>
					<If when={props.team?.managed_by_config_file}>
						<ConfigFileNotice hint='gateway_team' testID='team-limits-config-file' />
					</If>
					<DisabledArea disabled={!!props.team?.managed_by_config_file}>
						<View class='block space-y-1.5'>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{store.getTranslation('developer.admin.teams.concurrency')}</Text>
							</ShadLabel>
							<ShadInput
								modelValue={concurrency.value}
								onUpdateModelValue={($value: any) => {
									concurrency.value = $value;
								}}
								type='number'
								min='1'
								testID='team-limits-concurrency'
								placeholder={store.getTranslation('developer.admin.detail.no_cap')}
							/>
						</View>
						<DeveloperRateLimitRulesEditor
							modelValue={rules.value}
							onUpdateModelValue={($value: any) => {
								rules.value = $value;
							}}
						/>
					</DisabledArea>
					<If when={!props.team?.managed_by_config_file}>
						<View class='block space-y-1.5'>
							<ShadLabel>
								<Text class='shrink min-w-auto'>{store.getTranslation('developer.admin.reason')}</Text>
							</ShadLabel>
							<ShadTextarea
								modelValue={reason.value}
								onUpdateModelValue={($value: any) => {
									reason.value = $value;
								}}
								rows='2'
								maxlength='500'
								placeholder={store.getTranslation('developer.admin.reason_placeholder')}
							/>
						</View>
					</If>
				</View>
				<ShadDialogFooter>
					<ShadButton
						variant='outline'
						onClick={() => {
							emit('update:open', false);
						}}
					>
						<Text class='shrink min-w-auto'>{store.getTranslation(props.team?.managed_by_config_file ? 'common.close' : 'common.cancel')}</Text>
					</ShadButton>
					<If when={!props.team?.managed_by_config_file}>
						<ShadButton disabled={saving.value} onClick={save}>
							<If when={saving.value}>
								<Loader2 class='h-4 w-4 animate-spin' />
							</If>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.save')}</Text>
						</ShadButton>
					</If>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	);
}
