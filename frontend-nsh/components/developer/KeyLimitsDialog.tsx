import {View, Text} from 'nsh';
import {useEmit} from '../../lib/vue';
import DeveloperRateLimitRulesEditor from './RateLimitRulesEditor';
import {ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription, ShadDialogFooter, ShadButton} from '../../ui';
import {Loader2} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useDeveloperStore} from '../../stores/developerStore';
import type {DeveloperKey, DeveloperKeyRule} from '../../../frontend/types/developer';
import {ref, watch} from '../../lib/vue';
import {errorMessage} from '../../utils/format';
import type {ComponentProps} from '../../lib/vue';

export default function DeveloperKeyLimitsDialog(props: {open: boolean; apiKey: DeveloperKey | null} & ComponentProps) {
	const emit = useEmit(props);

	const store = useMainStore();
	const developer = useDeveloperStore();
	const rules = ref<DeveloperKeyRule[]>([]);
	const loading = ref(false);
	const saving = ref(false);

	watch(
		() => props.open,
		async value => {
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

	return (
		<ShadDialog
			open={props.open}
			onUpdateOpen={($event: any) => {
				emit('update:open', $event);
			}}
		>
			<ShadDialogContent class='max-h-[90dvh] overflow-y-auto sm:max-w-[600px]'>
				<ShadDialogHeader>
					<ShadDialogTitle>
						<Text>{store.getTranslation('developer.limits.title')}</Text>
					</ShadDialogTitle>
					<ShadDialogDescription>
						<Text>{store.getTranslation('developer.limits.description', {name: props.apiKey?.name ?? ''})}</Text>
					</ShadDialogDescription>
				</ShadDialogHeader>
				<If
					when={loading.value}
					else={
						<View class='block space-y-3 py-2'>
							<DeveloperRateLimitRulesEditor
								modelValue={rules.value}
								onUpdateModelValue={($value: any) => {
									rules.value = $value;
								}}
							/>
						</View>
					}
				>
					<View class='flex justify-center py-8 text-muted-foreground'>
						<Loader2 class='h-5 w-5 animate-spin' />
					</View>
				</If>
				<ShadDialogFooter>
					<ShadButton
						variant='outline'
						onClick={() => {
							emit('update:open', false);
						}}
					>
						<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
					</ShadButton>
					<ShadButton disabled={loading.value || saving.value} onClick={save}>
						<If when={saving.value}>
							<Loader2 class='h-4 w-4 animate-spin' />
						</If>
						<Text class='shrink min-w-auto'>{store.getTranslation('common.save')}</Text>
					</ShadButton>
				</ShadDialogFooter>
			</ShadDialogContent>
		</ShadDialog>
	);
}
